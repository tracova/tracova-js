import { uuid } from "./id";
import type { Data } from "./types";

/** "ok", "cancelled", or a word for the failure, e.g. "internal_error". */
export type SpanStatus = "ok" | "cancelled" | "internal_error" | (string & {});

export interface SpanOptions {
  /** Kind of work, e.g. "ui.render", "db", "http.client". */
  op: string;
  /** What is done, without ids and personal data: Tracova groups by it. */
  name: string;
}

// The server takes 1000, but a page's data must also fit a beacon.
const MAX_SPANS = 200;
const IDLE_AFTER = 1000;
const IDLE_MAX = 30_000;

const spanId = () => uuid().replace(/-/g, "").slice(0, 16);

/** One timed operation. */
export class Span {
  readonly id = spanId();
  status: SpanStatus | undefined;
  end_: number | undefined;
  data: Data = {};

  constructor(readonly tx: Transaction, readonly parent: string | undefined, readonly op: string, public name: string, public start = Date.now()) {}

  setStatus(status: SpanStatus): void {
    this.status = status;
  }

  setData(key: string, value: unknown): void {
    this.data[key] = value;
  }

  /** Starts an operation inside this one. */
  startSpan(o: SpanOptions, start?: number): Span {
    return this.tx.child(this, o, start);
  }

  /** Stops the clock; further calls do nothing. */
  end(at = Date.now()): void {
    if (this.end_ !== undefined) return;
    this.end_ = Math.max(at, this.start);
    this.status ??= "ok";
    this.tx.ended(this);
  }

  /** The W3C header that lets a server continue the trace. */
  get traceparent(): string {
    return `00-${this.tx.traceId}-${this.id}-${this.tx.sampled ? "01" : "00"}`;
  }
}

/** The root span of this application's part of a trace, and what it holds. */
export class Transaction {
  readonly traceId = uuid().replace(/-/g, "");
  readonly root: Span;
  readonly spans: Span[] = [];
  readonly measurements: Record<string, { value: number; unit: string }> = {};
  private open = new Set<Span>();
  private holds = 0;
  private last = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private limit: ReturnType<typeof setTimeout> | undefined;
  finished = false;

  /** idle: ends by itself a second after its last span, for pages and
   * screens, whose loading nobody declares finished. */
  constructor(o: SpanOptions & { start?: number }, readonly sampled: boolean, private readonly idle: boolean, private readonly done: (tx: Transaction) => void) {
    this.root = new Span(this, undefined, o.op, o.name, o.start);
    if (idle) {
      this.last = this.root.start;
      this.limit = background(() => this.finish(), IDLE_MAX);
      this.rest();
    }
  }

  child(parent: Span, o: SpanOptions, start?: number): Span {
    const s = new Span(this, parent.id, o.op, o.name, start);
    if (!this.finished) {
      this.open.add(s);
      clearTimeout(this.timer);
    }
    return s;
  }

  ended(s: Span): void {
    if (s === this.root) return this.finish();
    if (this.finished || !this.open.delete(s)) return;
    if (this.sampled && this.spans.length < MAX_SPANS) this.spans.push(s);
    this.last = Math.max(this.last, s.end_!);
    this.rest();
  }

  /** Adds an operation that was measured by someone else. */
  add(o: SpanOptions, start: number, end: number): void {
    if (!this.sampled || this.spans.length >= MAX_SPANS) return;
    const s = new Span(this, this.root.id, o.op, o.name, start);
    s.end_ = end;
    s.status = "ok";
    this.spans.push(s);
  }

  /** Keeps an idle transaction open until the returned function is called,
   * with the time up to which it was busy. */
  hold(): (until?: number) => void {
    this.holds++;
    clearTimeout(this.timer);
    let held = true;
    return (until = Date.now()) => {
      if (!held) return;
      held = false;
      this.holds--;
      this.last = Math.max(this.last, until);
      this.rest();
    };
  }

  finish(): void {
    if (this.finished) return;
    this.finished = true;
    clearTimeout(this.timer);
    clearTimeout(this.limit);
    this.root.end_ ??= Math.max(this.idle ? this.last : Date.now(), this.root.start);
    this.root.status ??= "ok";
    this.done(this);
  }

  private rest(): void {
    if (!this.idle || this.finished || this.open.size || this.holds) return;
    clearTimeout(this.timer);
    this.timer = background(() => this.finish(), IDLE_AFTER);
  }
}

/** A timer that does not keep a Node process alive. */
export function background(f: () => void, ms: number): ReturnType<typeof setTimeout> {
  const t = setTimeout(f, ms);
  (t as { unref?: () => void }).unref?.();
  return t;
}

const variable = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27}|(?=.*\d)[0-9a-f]{8,}|(?=.*\d)[\w-]{16,})$/i;

/** Turns "/orders/1234?x=1" into "/orders/:id", so that pages group. */
export function routeOf(url: string): string {
  return withoutQuery(url).split("/").map((s) => (variable.test(s) ? ":id" : s)).join("/");
}

export const withoutQuery = (url: string): string => url.replace(/[?#].*$/, "").replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, "$1");

export function httpStatus(code: number | undefined): SpanStatus {
  if (code === undefined || code >= 500) return "internal_error";
  if (code === 404) return "not_found";
  if (code === 429) return "resource_exhausted";
  if (code === 401 || code === 403) return "permission_denied";
  return code >= 400 ? "invalid_argument" : "ok";
}
