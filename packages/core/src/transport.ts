import { concat, utf8 } from "./bytes";
import type { Dsn } from "./dsn";
import type { QueueStore } from "./types";

export type Category = "error" | "session" | "trace" | "log" | "metric" | "profile" | "replay" | "user_report" | "visit" | "bot";
type ItemType = "event" | "session" | "transaction" | "log" | "metric" | "profile" | "replay_event" | "user_report" | "page_view" | "bot_request";

/** One more item of an envelope, e.g. an attachment. */
export interface Part {
  header: { type: string } & Record<string, unknown>;
  body: string | Uint8Array;
}

export interface Extra {
  /** The event's id. */
  id?: string;
  /** What it counts as when dropped; default 1. */
  n?: number;
  /** Takes the place of what waits with the same value here. */
  replaces?: string;
  /** More fields of the item's header. */
  header?: Record<string, unknown>;
  parts?: Part[];
}

interface Item extends Extra {
  category: Category;
  type: ItemType;
  /** JSON, always one line. */
  payload: string;
  queued: number;
}

const MAX_QUEUE = 100;
// A replay's segments are large: while the server is away only these wait.
const MAX_REPLAY = 20;
const MAX_AGE = 3_600_000;
// Items kept on a device may wait for days until it is online again.
const MAX_STORED_AGE = 7 * 86_400_000;
const MAX_HELD_RETRY = 60_000;
const REQUEST_TIMEOUT = 15_000;
const GZIP_FROM = 16 << 10;
// Browsers refuse larger beacons.
const MAX_BEACON = 60 << 10;

type Outcome = { sent: true } | { sent: false; drop: true; reason: string } | { sent: false; drop: false; wait: number; reason: string };

export interface TransportOptions {
  dsn: Dsn;
  sdk: { name: string; version: string };
  log: (...args: unknown[]) => void;
  store?: QueueStore;
}

/** Sends queued items one after the other; adding never waits or throws. */
export class Transport {
  private queue: Item[] = [];
  private discarded = new Map<string, number>();
  private held = new Map<string, number>();
  private running: Promise<void> | undefined;
  private skipWait: (() => void) | undefined;
  private closed = false;
  private readonly url: string;
  private readonly metricsUrl: string;
  private known: Promise<Record<string, unknown> | undefined> | undefined;
  private readonly auth: string;
  private readonly fetch: typeof fetch | undefined;
  private restored: Promise<void>;
  private saving: Promise<void> = Promise.resolve();
  private savePending = false;

  constructor(private readonly o: TransportOptions) {
    this.auth = `key=${encodeURIComponent(o.dsn.key)}&sdk=${encodeURIComponent(`${o.sdk.name}/${o.sdk.version}`)}`;
    // In the query, not a header: with a text body the browser then needs no
    // preflight request, and sendBeacon can use the same address.
    this.url = `${o.dsn.base}/envelope?${this.auth}`;
    this.metricsUrl = `${o.dsn.base.replace(/[^/]+$/, "otlp")}/v1/metrics?${this.auth}`;
    // Taken before breadcrumbs wrap it, so the SDK never records itself.
    this.fetch = typeof fetch === "function" ? fetch.bind(globalThis) : undefined;
    this.restored = o.store ? this.restore(o.store) : Promise.resolve();
  }

  add(category: Category, type: ItemType, payload: string, extra: Extra = {}): boolean {
    if (this.closed) return false;
    const { n, replaces } = extra;
    // The first in the queue may be on its way.
    if (replaces) this.queue = this.queue.filter((i, at) => at === 0 || i.replaces !== replaces);
    if (category === "replay" && this.queue.filter((i) => i.category === "replay").length >= MAX_REPLAY) {
      this.discard("queue_overflow", category, n);
      return false;
    }
    if (this.queue.length >= MAX_QUEUE) {
      // An error, or what a person wrote, is worth more than the oldest trace, log or measurement.
      const worth = category === "error" || category === "user_report";
      const other = worth ? this.queue.find((i, at) => at > 0 && i.category !== "error" && i.category !== "session" && i.category !== "user_report") : undefined;
      if (!other) {
        this.discard("queue_overflow", category, n);
        return false;
      }
      this.discard("queue_overflow", other.category, other.n);
      this.remove(other);
    }
    this.queue.push({ category, type, payload, queued: Date.now(), ...extra });
    this.save();
    this.run();
    return true;
  }

  discard(reason: string, category: Category, n = 1): void {
    const k = `${reason}|${category}`;
    this.discarded.set(k, (this.discarded.get(k) ?? 0) + n);
  }

  /** Forgets what waits of a type, also from before a restart. */
  drop(type: ItemType): void {
    const gone = () => {
      this.queue = this.queue.filter((i) => i.type !== type);
      this.save();
    };
    gone();
    if (this.o.store) void this.restored.then(gone);
  }

  /** Try now instead of waiting, e.g. when the device is online again. */
  wake(): void {
    this.skipWait?.();
    if (this.queue.length) this.run();
  }

  /** Resolves true once everything is sent, false after timeout ms. */
  async flush(timeout: number): Promise<boolean> {
    this.wake();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), timeout)));
    const all = (async () => {
      while (!this.closed && (this.queue.length || this.running)) await this.run();
      if (this.closed) return this.queue.length === 0;
      if (this.discarded.size) await this.post(undefined);
      return true;
    })();
    const ok = await Promise.race([all, late]);
    clearTimeout(timer);
    return ok;
  }

  /** Waits until the queue is on the device. */
  async saved(): Promise<void> {
    await this.restored;
    await this.saving;
  }

  close(): void {
    this.closed = true;
    this.skipWait?.();
  }

  /** Hands what is waiting to the browser, which sends it after the page is
   * gone. An item being sent right now may arrive twice; its id settles it. */
  beacon(send: (url: string, body: string | Blob) => boolean): void {
    for (const item of this.queue.slice()) {
      if (this.isHeld(item.category)) continue;
      const body = this.encode(item, false);
      if (body.length > MAX_BEACON) continue;
      if (item.category === "metric") {
        // Its format needs a header, which a beacon cannot have.
        this.fetch?.(this.metricsUrl, { method: "POST", headers: JSON_TYPE, body: body as BodyInit, credentials: "omit", keepalive: true }).catch(() => {});
      } else if (!send(this.url, typeof body === "string" ? body : new Blob([body as BlobPart]))) continue;
      this.remove(item);
    }
  }

  /** The project's settings for SDKs; undefined when they cannot be read. */
  settings(): Promise<Record<string, unknown> | undefined> {
    return (this.known ??= this.readSettings());
  }

  private async readSettings(): Promise<Record<string, unknown> | undefined> {
    try {
      const res = await this.fetch?.(`${this.o.dsn.base}/config?${this.auth}`, { credentials: "omit" });
      return res?.ok ? ((await res.json()) as Record<string, unknown>) : undefined;
    } catch (err) {
      this.o.log("the project's settings are out of reach", err);
      return undefined;
    }
  }

  /** Whether url is one of the SDK's own requests. */
  owns(url: string): boolean {
    return url.startsWith(this.o.dsn.base) || url.startsWith(this.metricsUrl);
  }

  private run(): Promise<void> {
    this.running ??= this.loop().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async loop(): Promise<void> {
    await this.restored;
    for (let attempt = 0; this.queue.length && !this.closed; ) {
      const item = this.queue[0]!;
      const maxAge = this.o.store ? MAX_STORED_AGE : MAX_AGE;
      if (this.isHeld(item.category)) {
        this.discard("ratelimit_backoff", item.category, item.n);
        this.remove(item);
        continue;
      }
      const out = await this.post(item);
      if (out.sent) {
        attempt = 0;
        this.remove(item);
      } else if (out.drop || Date.now() - item.queued > maxAge) {
        attempt = 0;
        this.discard(out.reason, item.category, item.n);
        this.remove(item);
      } else if (this.queue.includes(item)) {
        await this.pause(out.wait || backoff(attempt++));
      }
    }
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.skipWait = undefined;
        resolve();
      };
      const timer = setTimeout(done, ms);
      (timer as { unref?: () => void }).unref?.();
      this.skipWait = done;
    });
  }

  private async post(item: Item | undefined): Promise<Outcome> {
    if (!this.fetch) return { sent: false, drop: true, reason: "internal_error" };
    const metric = item?.category === "metric"; // goes elsewhere, and cannot carry a report
    const report = metric ? new Map<string, number>() : this.discarded;
    if (!metric) this.discarded = new Map();
    const body = this.encode(item, true, report);
    const failed = (o: Outcome): Outcome => {
      for (const [k, n] of report) this.discarded.set(k, (this.discarded.get(k) ?? 0) + n);
      return o;
    };
    const abort = typeof AbortController === "function" ? new AbortController() : undefined;
    const timer = setTimeout(() => abort?.abort(), REQUEST_TIMEOUT);
    try {
      const headers: Record<string, string> = metric ? { ...JSON_TYPE } : { "Content-Type": "text/plain;charset=UTF-8" };
      const zipped = await gzip(body);
      if (zipped) headers["Content-Encoding"] = "gzip";
      const res = await this.fetch(metric ? this.metricsUrl : this.url, {
        method: "POST", headers, body: zipped ?? (body as BodyInit), credentials: "omit", ...(abort ? { signal: abort.signal } : {}),
      });
      if (res.ok) {
        this.holdLimited(res.headers.get("X-Tracova-Rate-Limits"));
        return { sent: true };
      }
      this.o.log("server answered", res.status, await res.text().catch(() => ""));
      const wait = seconds(res.headers.get("Retry-After"));
      if (res.status === 429) {
        if (wait > MAX_HELD_RETRY) {
          if (item) this.held.set(item.category, Date.now() + wait);
          return failed({ sent: false, drop: true, reason: "ratelimit_backoff" });
        }
        return failed({ sent: false, drop: false, wait, reason: "ratelimit_backoff" });
      }
      if (res.status >= 500) return failed({ sent: false, drop: false, wait: Math.min(wait, MAX_HELD_RETRY), reason: "network_error" });
      return failed({ sent: false, drop: true, reason: "send_error" });
    } catch (err) {
      this.o.log("send failed", err);
      return failed({ sent: false, drop: false, wait: 0, reason: "network_error" });
    } finally {
      clearTimeout(timer);
    }
  }

  private encode(item: Item | undefined, withReport: boolean, report?: Map<string, number>): string | Uint8Array {
    if (item?.category === "metric") return item.payload;
    const now = new Date().toISOString();
    const lines = [JSON.stringify({ sent_at: now, sdk: this.o.sdk, ...(item?.id ? { event_id: item.id } : {}) })];
    if (item) lines.push(JSON.stringify({ type: item.type, ...item.header, ...(item.header ? { length: utf8(item.payload).length } : {}) }), item.payload);
    if (withReport && report?.size) {
      const discarded_events = Array.from(report, ([k, quantity]) => {
        const [reason, category] = k.split("|");
        return { reason, category, quantity };
      });
      lines.push(JSON.stringify({ type: "client_report" }), JSON.stringify({ timestamp: now, discarded_events }));
    }
    const head = lines.join("\n") + "\n";
    if (!item?.parts?.length) return head;
    const chunks: (string | Uint8Array)[] = [head];
    for (const { header, body } of item.parts) {
      const length = typeof body === "string" ? utf8(body).length : body.length;
      chunks.push(JSON.stringify({ ...header, length }) + "\n", body, "\n");
    }
    return chunks.every((c) => typeof c === "string") ? chunks.join("") : concat(chunks);
  }

  /** Whether the server asked to send no more of a category for now. */
  isHeld(category: Category): boolean {
    return Date.now() < (this.held.get(category) ?? 0);
  }

  // "<retry_after>:<category>:<reason>, …"
  private holdLimited(header: string | null): void {
    for (const part of (header ?? "").split(",")) {
      const [after, category] = part.trim().split(":");
      const ms = seconds(after ?? null);
      if (category && ms) this.held.set(category, Date.now() + ms);
    }
  }

  private remove(item: Item): void {
    const i = this.queue.indexOf(item);
    if (i >= 0) this.queue.splice(i, 1);
    this.save();
  }

  private async restore(store: QueueStore): Promise<void> {
    try {
      const old = JSON.parse((await store.load()) ?? "[]") as Item[];
      if (!Array.isArray(old)) return;
      const valid = old.filter((i) => i && typeof i.payload === "string" && typeof i.type === "string" && typeof i.queued === "number");
      this.queue = valid.concat(this.queue).slice(0, MAX_QUEUE);
      if (valid.length) setTimeout(() => this.run(), 0);
    } catch (err) {
      this.o.log("the stored queue is unreadable", err);
    }
  }

  // One write at a time; changes made meanwhile are covered by one more.
  private save(): void {
    const store = this.o.store;
    if (!store || this.savePending) return;
    this.savePending = true;
    this.saving = Promise.all([this.restored, this.saving])
      .then(() => {
        this.savePending = false;
        // Files and recordings are too large for a device's key-value store.
        return store.save(JSON.stringify(this.queue.filter((i) => i.category !== "replay").map(({ parts: _, ...i }) => i)));
      })
      .catch((err) => this.o.log("the queue was not stored", err));
  }
}

// 1 s, 2 s, 4 s … 30 s, with jitter so that clients do not return together.
function backoff(attempt: number): number {
  const ms = Math.min(1000 * 2 ** attempt, 30_000);
  return ms / 2 + Math.random() * (ms / 2);
}

function seconds(v: string | null): number {
  const n = Number.parseInt(v ?? "", 10);
  return n > 0 ? n * 1000 : 0;
}

const JSON_TYPE = { "Content-Type": "application/json" };

async function gzip(body: string | Uint8Array): Promise<Blob | undefined> {
  if (body.length < GZIP_FROM || typeof CompressionStream !== "function" || typeof Response !== "function") return undefined;
  try {
    return await new Response(new Blob([body as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  } catch {
    return undefined;
  }
}
