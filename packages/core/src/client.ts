import { attachmentParts } from "./attachments";
import { LogBuffer } from "./logs";
import { MetricBuffer } from "./metrics";
import type { Transaction } from "./trace";
import { Tracing } from "./tracing";
import { parseDsn } from "./dsn";
import { uuid } from "./id";
import { createScrubber, type Scrubber } from "./scrub";
import { exceptionsOf } from "./stack";
import { Session } from "./session";
import { Transport, type Part } from "./transport";
import type { Visits } from "./visits";
import type { Breadcrumb, CaptureContext, Data, Integration, Level, Options, Platform, TracovaEvent, User, UserReport } from "./types";

export const VERSION = "0.3.0";

const MAX_BREADCRUMBS = 100;
const MAX_EVENT_CHARS = 400_000; // the server takes 512 KiB
const MAX_SNAPSHOT_CHARS = 200_000; // the server takes 256 KiB
// A render loop can throw thousands of errors a second.
const BURST = 30;
const BURST_WINDOW = 10_000;
const MAX_REPORT_CHARS = 4000; // the server cuts there
// Later, a report is hardly about that error.
const RECENT_ERROR = 10 * 60_000;

/** Holds the scope of an application and sends its events. */
export class Client {
  readonly scrub: Scrubber;
  readonly transport: Transport | undefined;
  readonly tracing: Tracing;
  readonly metrics: MetricBuffer;
  user: User | undefined;
  /** Set by the platform's package when analytics is on. */
  visits: Visits | undefined;
  private readonly logs: LogBuffer;
  private integrations: Integration[] = [];
  private tags: Record<string, string> = {};
  private contexts: Record<string, Data> = {};
  private breadcrumbs: Breadcrumb[] = [];
  private seen = new WeakSet<object>();
  private recent: number[] = [];
  private session: Session | undefined;
  private lastError: { id: string; at: number } | undefined;

  constructor(readonly options: Options, private readonly platform: Platform) {
    this.scrub = createScrubber(options.scrubKeys);
    for (const name of ["sampleRate", "tracesSampleRate"] as const) {
      const rate = options[name];
      if (rate !== undefined && !(rate >= 0 && rate <= 1)) throw new Error(`tracova: ${name} must be between 0 and 1`);
    }
    this.tracing = new Tracing(this, options.tracesSampleRate);
    this.logs = new LogBuffer(this);
    this.metrics = new MetricBuffer(this);
    if (!options.dsn) {
      this.log("no DSN: nothing will be sent");
      return;
    }
    this.transport = new Transport({
      dsn: parseDsn(options.dsn), sdk: { name: platform.sdkName, version: VERSION }, log: this.log, ...(platform.store ? { store: platform.store } : {}),
    });
  }

  /** Lets i take part in what is sent; returns the undo. */
  use(i: Integration): () => void {
    this.integrations.push(i);
    return () => {
      this.integrations = this.integrations.filter((x) => x !== i);
    };
  }

  /** Reports anything thrown; returns the event id, or "" when nothing is sent. */
  captureException(thrown: unknown, context: CaptureContext = {}): string {
    // The same error reaches an error boundary and window.onerror.
    if (typeof thrown === "object" && thrown !== null) {
      if (this.seen.has(thrown)) return "";
      this.seen.add(thrown);
    }
    const mechanism = context.mechanism ?? { type: "generic", handled: true };
    const here = new Error().stack;
    return this.capture(() => {
      const exception = exceptionsOf(thrown, mechanism, this.platform.frame ?? ((f) => f), here);
      return { level: context.level ?? "error", exception };
    }, context);
  }

  captureMessage(message: string, context: CaptureContext | Level = {}): string {
    const c = typeof context === "string" ? { level: context } : context;
    return this.capture(() => ({ level: c.level ?? "info", message }), c);
  }

  /** Sends what a user wrote; returns the report's id, or "" when nothing is sent. */
  captureUserReport(report: UserReport): string {
    const transport = this.transport;
    if (!transport) return "";
    try {
      const message = String(report.message ?? "").trim().slice(0, MAX_REPORT_CHARS);
      if (!message || transport.isHeld("user_report")) return "";
      const { release, environment = "production" } = this.options;
      const { fields, platform } = this.platform;
      const last = this.lastError && Date.now() - this.lastError.at < RECENT_ERROR ? this.lastError.id : undefined;
      let replay_id: string | undefined;
      this.each((i) => (replay_id = i.reported?.() ?? replay_id));
      const id = uuid();
      const payload = JSON.stringify(this.scrub.value({
        report_id: id, kind: report.kind ?? "problem", message, name: report.name, email: report.email, phone: report.phone,
        user_id: this.user?.id, platform, environment, release, route: fields?.().transaction,
        event_id: report.eventId || last, trace_id: this.tracing.link()?.trace_id, replay_id,
      }));
      return transport.add("user_report", "user_report", payload) ? id : "";
    } catch (err) {
      this.log("user report lost", err);
      return "";
    }
  }

  setUser(user: User | null): void {
    this.user = user ?? undefined;
    this.session?.setUser(this.user?.id);
  }

  setTag(key: string, value: string): void {
    this.tags[key] = value;
  }

  setContext(name: string, data: Data | null): void {
    if (data) this.contexts[name] = this.scrub.value(data) as Data;
    else delete this.contexts[name];
  }

  addBreadcrumb(b: Breadcrumb): void {
    // Copied now: the caller may change the data before an event is sent.
    const copy = this.scrub.value({ timestamp: new Date().toISOString(), ...b }) as Breadcrumb;
    this.breadcrumbs.push(copy);
    if (this.breadcrumbs.length > MAX_BREADCRUMBS) this.breadcrumbs.shift();
    this.each((i) => i.breadcrumb?.(copy));
  }

  /** Starts counting this use of the application for release health. */
  startSession(): Session | undefined {
    const { release, environment = "production" } = this.options;
    if (!release || !this.transport) return undefined;
    this.session?.end();
    this.session = new Session({ release, environment }, this.user?.id, (s) => this.transport!.add("session", "session", s));
    return this.session;
  }

  /** Sends a line to the log explorer, linked to the open page or screen. */
  logLine(level: Level, message: string, attributes?: Data): void {
    if (!this.transport) return;
    try {
      this.logs.add(level, message, attributes, this.user?.id);
    } catch (err) {
      this.log("log line lost", err);
    }
  }

  sendTransaction(tx: Transaction): void {
    if (!tx.sampled || !this.transport) return;
    try {
      const { root, spans, measurements } = tx;
      const o = this.options;
      const { contexts, fields, platform } = this.platform;
      const url = fields?.().request?.url;
      const payload = JSON.stringify(this.scrub.value({
        event_id: uuid().replace(/-/g, ""), type: "transaction", platform, transaction: root.name,
        start_timestamp: root.start / 1000, timestamp: root.end_! / 1000,
        environment: o.environment ?? "production", release: o.release, dist: o.dist, user: this.user, tags: this.tags,
        ...(url ? { request: { url: this.scrub.url(url) } } : {}),
        contexts: { ...contexts?.(), trace: { trace_id: tx.traceId, span_id: root.id, op: root.op, status: root.status, data: root.data } },
        measurements,
        spans: spans.map((s) => ({
          span_id: s.id, parent_span_id: s.parent, op: s.op, description: s.name, status: s.status, data: s.data,
          start_timestamp: s.start / 1000, timestamp: s.end_! / 1000,
        })),
      }));
      if (payload.length > MAX_EVENT_CHARS) this.transport.discard("too_large", "trace");
      else this.transport.add("trace", "transaction", payload);
    } catch (err) {
      this.log("transaction lost", err);
    }
  }

  /** Queues what is still being collected, e.g. before the page goes. */
  drain(): void {
    this.logs.send();
    this.metrics.send();
  }

  flush(timeout = 2000): Promise<boolean> {
    this.drain();
    return this.transport ? this.transport.flush(timeout) : Promise.resolve(true);
  }

  async close(timeout = 2000): Promise<boolean> {
    this.session?.end();
    const ok = await this.flush(timeout);
    this.transport?.close();
    return ok;
  }

  /** The SDK's own messages, when debug is on. */
  readonly log = (...args: unknown[]): void => {
    if (this.options.debug) originalWarn("[tracova]", ...args);
  };

  private each(f: (i: Integration) => void): void {
    for (const i of this.integrations) {
      try {
        f(i);
      } catch (err) {
        this.log("an integration failed", err);
      }
    }
  }

  /** What the application says about its state, if it does. */
  private snapshot(): Part[] {
    try {
      const state = this.options.snapshot?.();
      if (!state) return [];
      const body = JSON.stringify(this.scrub.value(state));
      if (body.length <= MAX_SNAPSHOT_CHARS) return [{ header: { type: "snapshot" }, body }];
      this.log("snapshot too large: left out");
    } catch (err) {
      this.log("snapshot lost", err);
    }
    return [];
  }

  // Nothing here may break the application: a bug, also in beforeSend, only
  // loses the event.
  private capture(build: () => Partial<TracovaEvent> & { level: Level }, context: CaptureContext): string {
    const transport = this.transport;
    if (!transport) return "";
    try {
      const { fields, contexts, platform } = this.platform;
      const o = this.options;
      const base = build();
      const trace = this.tracing.link();
      let event: TracovaEvent | null = {
        event_id: uuid().replace(/-/g, ""), timestamp: new Date().toISOString(), platform,
        environment: o.environment ?? "production", ...(o.release ? { release: o.release } : {}), ...(o.dist ? { dist: o.dist } : {}),
        ...fields?.(), ...base,
        ...(this.user ? { user: this.user } : {}),
        tags: { ...this.tags, ...context.tags },
        contexts: { ...contexts?.(), ...(trace ? { trace } : {}), ...this.contexts, ...context.contexts },
        breadcrumbs: this.breadcrumbs.slice(),
      };
      // Before sampling: release health counts every error.
      if (base.level === "error" || base.level === "fatal") this.session?.error(context.mechanism?.handled === false);
      if (o.sampleRate !== undefined && Math.random() >= o.sampleRate) {
        transport.discard("sample_rate", "error");
        return "";
      }
      const now = Date.now();
      this.recent = this.recent.filter((t) => now - t < BURST_WINDOW);
      if (this.recent.length >= BURST) {
        transport.discard("sdk_burst_limit", "error");
        return "";
      }
      this.recent.push(now);
      const failed = base.level === "error" || base.level === "fatal";
      this.each((i) => i.event?.(event!));
      if (o.beforeSend && !(event = o.beforeSend(event))) {
        transport.discard("before_send", "error");
        return "";
      }
      let payload = JSON.stringify(this.scrub.event(event));
      if (payload.length > MAX_EVENT_CHARS) {
        this.log("event too large: sent without breadcrumbs and contexts");
        payload = JSON.stringify(this.scrub.event({ ...event, breadcrumbs: [], contexts: { ...(trace ? { trace } : {}), ...(event.contexts?.replay ? { replay: event.contexts.replay } : {}) } }));
      }
      if (payload.length > MAX_EVENT_CHARS) {
        transport.discard("too_large", "error");
        return "";
      }
      const parts = [...(failed ? this.snapshot() : []), ...attachmentParts(context.attachments, this.log)];
      if (!transport.add("error", "event", payload, { id: event.event_id, ...(parts.length ? { parts } : {}) })) return "";
      const sent = event;
      if (failed) this.lastError = { id: sent.event_id, at: Date.now() };
      this.each((i) => i.queued?.(sent));
      return sent.event_id;
    } catch (err) {
      this.log("event lost", err);
      return "";
    }
  }
}

// Taken before console breadcrumbs wrap it.
const originalWarn = typeof console === "undefined" ? () => {} : console.warn.bind(console);
