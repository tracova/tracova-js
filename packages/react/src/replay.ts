import { utf8, uuid, type Breadcrumb, type Client, type TracovaEvent } from "@tracova/core";
import { masking, type Masking, type RecordedEvent, type Recorder as Record_, type ReplaySettings } from "./masking";

type Undo = () => void;

/** While waiting for an error, a new picture of the page is taken this
 * often; what is older than the one before is forgotten. */
const WINDOW = 30_000;
/** How long recording goes on after an error. */
const TAIL = 30_000;
const SEND_EVERY = 10_000;
const SEND_FROM_CHARS = 2_000_000;
/** Nobody has touched the page for this long: nothing to see. */
const IDLE = 5 * 60_000;
// The server's limits: 640 KiB as sent, 10 MiB unpacked.
const MAX_SEGMENT = 640 << 10;
const MAX_CHARS = 9_000_000;
/** A visit goes on after a page load within this time. */
const RESUME = 15 * 60_000;
const KEY = "tracova.replay";

interface State {
  id: string;
  mode: "session" | "buffer";
  segment: number;
  started: number;
}

/** Records the page: whole visits, or only the time around an error, as the
 * project's settings say. The recorder is loaded only when they ask for it. */
export function replay(client: Client): Undo {
  let undo: Undo | undefined;
  let stopped = false;
  void (async () => {
    const s = (await client.transport?.settings())?.replay as ReplaySettings | undefined;
    if (stopped || !s || s.recording_mode === "disabled") return;
    const state = resume(s) ?? choose(s);
    if (!state) return;
    const { record } = await import("@rrweb/record");
    if (!stopped) undo = new Recorder(client, record, s, state).start();
  })().catch((err) => client.log("no session replay", err));
  return () => {
    stopped = true;
    undo?.();
  };
}

const fresh = (mode: State["mode"]): State => ({ id: uuid(), mode, segment: 0, started: Date.now() });

function choose(s: ReplaySettings): State | undefined {
  if (Math.random() < s.session_sample_rate) return fresh("session");
  return Math.random() < s.error_sample_rate ? fresh("buffer") : undefined;
}

// Taken out of the storage, not only read: a duplicated tab gets a copy of
// it, and two pages must not write the same replay.
function resume(s: ReplaySettings): State | undefined {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!raw) return undefined;
    const { left, ...state } = JSON.parse(raw) as State & { left: number };
    const now = Date.now();
    return state.mode === "session" && s.session_sample_rate > 0 && now - left < RESUME && now - state.started < s.max_duration_s * 1000 ? state : undefined;
  } catch {
    return undefined;
  }
}

class Recorder {
  private readonly mask: Masking;
  private readonly reduced: boolean;
  private stopRecording: Undo | undefined;
  private events: string[] = [];
  private chars = 0;
  private from = 0;
  private to = 0;
  /** Where the latest picture of the page begins, while buffering. */
  private checkout = 0;
  private buffering: boolean;
  private tailEnd = 0;
  private touched = Date.now();
  private paused = false;
  private urls = new Set<string>();
  private errors = new Set<string>();
  private traces = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly client: Client, private readonly record: Record_, private readonly s: ReplaySettings, private state: State) {
    this.mask = masking(client, s);
    this.reduced = s.recording_mode === "reduced";
    this.buffering = state.mode === "buffer";
  }

  start(): Undo {
    this.begin();
    this.timer = setInterval(() => this.tick(), SEND_EVERY);
    const leave = this.client.use({ event: this.onEvent, queued: this.onQueued, reported: this.onReported, breadcrumb: this.onBreadcrumb });
    const onHide = () => {
      this.send(true);
      this.keep();
    };
    const onShow = (e: PageTransitionEvent) => {
      // Back from the back/forward cache: another page may have gone on.
      if (e.persisted && this.stopRecording) this.restart(resume(this.s) ?? fresh(this.state.mode));
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") this.send(true);
    };
    const onTouch = () => {
      this.touched = Date.now();
      if (this.paused) {
        this.paused = false;
        this.begin();
      }
    };
    const touches = ["pointerdown", "keydown", "scroll", "pointermove"] as const;
    // In the capture phase, so before init's own listeners: those hand the
    // queue to the browser and must find the last segment in it.
    window.addEventListener("pagehide", onHide, true);
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisibility, true);
    touches.forEach((t) => window.addEventListener(t, onTouch, { passive: true, capture: true }));
    return () => {
      leave();
      this.end();
      window.removeEventListener("pagehide", onHide, true);
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisibility, true);
      touches.forEach((t) => window.removeEventListener(t, onTouch, { capture: true }));
    };
  }

  private begin(): void {
    this.stopRecording = this.record({
      emit: (e: unknown, isCheckout?: boolean) => this.take(e as RecordedEvent, isCheckout),
      ...this.mask.options,
      ...(this.state.mode === "buffer" ? { checkoutEveryNms: WINDOW } : {}),
      sampling: { mousemove: 100, scroll: 150, media: 800, input: "last" },
      slimDOMOptions: "all",
      recordCanvas: false,
      // A bug in the recorder must not reach the application.
      errorHandler: (err) => {
        this.client.log("replay", err);
        return true;
      },
    });
  }

  private take(e: RecordedEvent, isCheckout = false): void {
    try {
      this.mask.clean(e);
      if (this.buffering && isCheckout && e.type === 4) {
        // Type 4 opens a new picture. Keep the one before it, too.
        this.drop(this.checkout);
        this.checkout = this.events.length;
      }
      const text = JSON.stringify(e);
      if (!this.events.length) this.from = e.timestamp;
      this.to = Math.max(this.to, e.timestamp);
      this.events.push(text);
      this.chars += text.length + 1;
      this.urls.add(this.client.scrub.url(location.href));
      if (this.chars > MAX_CHARS) {
        this.client.log("the page changes too much to be recorded");
        this.client.transport?.discard("too_large", "replay");
        this.end();
      } else if (!this.buffering && this.chars > SEND_FROM_CHARS) this.send();
    } catch (err) {
      this.client.log("replay event lost", err);
    }
  }

  /** Forgets the first n events. */
  private drop(n: number): void {
    if (!n) return;
    this.events.splice(0, n);
    this.chars = this.events.reduce((sum, e) => sum + e.length + 1, 0);
    if (this.events[0]) this.from = (JSON.parse(this.events[0]) as RecordedEvent).timestamp;
    this.checkout = 0;
  }

  private tick(): void {
    const now = Date.now();
    if (this.client.transport?.isHeld("replay")) return this.end(); // the quota is spent
    if (this.buffering || this.paused) return;
    this.send();
    if (this.state.mode === "buffer") {
      if (now > this.tailEnd) this.restart(fresh("buffer"));
    } else if (now - this.state.started > this.s.max_duration_s * 1000) this.end();
    else if (now - this.touched > IDLE) {
      this.stopRecording?.();
      this.paused = true;
    }
  }

  /** Begins another replay with a new picture of the page. */
  private restart(state: State): void {
    this.stopRecording?.();
    this.state = state;
    this.buffering = state.mode === "buffer";
    this.reset();
    this.errors.clear();
    this.traces.clear();
    this.begin();
  }

  private reset(): void {
    this.events = [];
    this.chars = this.from = this.to = this.checkout = 0;
    this.urls.clear();
  }

  private end(): void {
    if (!this.stopRecording) return;
    clearInterval(this.timer);
    this.stopRecording();
    this.stopRecording = undefined;
    if (!this.buffering && !this.client.transport?.isHeld("replay") && this.chars <= MAX_CHARS) this.send(true);
    this.reset();
  }

  private keep(): void {
    if (this.state.mode !== "session" || !this.stopRecording) return;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ ...this.state, left: Date.now() }));
    } catch {
      // the next page starts a replay of its own
    }
  }

  /** Queues what was recorded as one segment. now: do not wait for it to be
   * compressed, the page may be going. */
  private send(now = false): void {
    if (this.buffering || !this.events.length) return;
    const { client, state } = this;
    const { release, environment = "production" } = client.options;
    const recording = `[${this.events.join(",")}]`;
    const trace = client.tracing.link();
    if (trace) this.traces.add(trace.trace_id);
    const header = {
      type: "replay_recording", replay_id: state.id, segment_id: state.segment++, mode: state.mode, masked: this.mask.masked,
      started_at: this.from / 1000, ended_at: this.to / 1000,
    };
    const about = JSON.stringify(client.scrub.value({
      replay_id: state.id, platform: "javascript", release, environment, user: client.user,
      urls: [...this.urls].slice(0, 50), error_ids: [...this.errors].slice(-100), trace_ids: [...this.traces].slice(-100),
    }));
    this.reset();
    const queue = (body: string | Uint8Array) => {
      if ((typeof body === "string" ? utf8(body).length : body.length) > MAX_SEGMENT) {
        client.log("replay segment too large");
        client.transport?.discard("too_large", "replay");
        // Without this part the rest cannot be played.
        if (this.state === state) this.end();
        return;
      }
      client.transport?.add("replay", "replay_event", about, { parts: [{ header, body }] });
    };
    if (now && recording.length < MAX_SEGMENT / 2) queue(recording);
    else void zip(recording).then(queue);
  }

  private readonly onEvent = (e: TracovaEvent): void => {
    if (!this.stopRecording || this.paused) return;
    if (this.buffering && !this.s.trigger_conditions.levels.includes(e.level)) return;
    e.contexts = { ...e.contexts, replay: { replay_id: this.state.id } };
  };

  private readonly onQueued = (e: TracovaEvent): void => {
    if (e.contexts?.replay?.replay_id !== this.state.id) return;
    this.errors.add(e.event_id);
    if (this.state.mode !== "buffer" || !this.s.trigger_conditions.levels.includes(e.level)) return;
    this.save();
  };

  // Whatever levels the project keeps: a person took the time to write.
  private readonly onReported = (): string | undefined => {
    if (!this.stopRecording || this.paused) return undefined;
    if (this.state.mode === "buffer") this.save();
    return this.state.id;
  };

  /** Keeps what was buffered, and records on for a while. */
  private save(): void {
    this.tailEnd = Date.now() + TAIL;
    if (!this.buffering) return;
    this.buffering = false;
    // What the error does to the page belongs to it.
    setTimeout(() => this.send(), 500);
  }

  private readonly onBreadcrumb = (b: Breadcrumb): void => {
    if (!this.stopRecording || this.paused || (this.reduced && b.category === "console")) return;
    const at = Date.parse(b.timestamp ?? "") / 1000;
    if (b.type !== "http") return this.record.addCustomEvent("breadcrumb", { ...b, timestamp: at });
    const { method, url, duration_ms = 0, status_code } = (b.data ?? {}) as { method?: string; url?: string; duration_ms?: number; status_code?: number };
    this.record.addCustomEvent("performanceSpan", {
      op: "resource.fetch", description: url && this.client.scrub.url(url), startTimestamp: at - duration_ms / 1000, endTimestamp: at, data: { method, statusCode: status_code },
    });
  };
}

async function zip(text: string): Promise<string | Uint8Array> {
  if (typeof CompressionStream !== "function") return text;
  try {
    return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  } catch {
    return text;
  }
}
