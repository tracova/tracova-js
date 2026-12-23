import type { Client } from "./client";
import { Span, Transaction, type SpanOptions } from "./trace";

/** The server's own default, used until the project's setting is known. */
const DEFAULT_RATE = 0.1;
const RATE_KEY = "tracova.traces_sample_rate";

type Ids = { trace_id: string; span_id: string };

/** Decides what is recorded, and knows the page or screen that is open. */
export class Tracing {
  /** The page or screen that is still loading. */
  active: Transaction | undefined;
  private current: Ids | undefined;
  private remote: number | undefined;
  private asked = false;

  constructor(private readonly client: Client, private readonly option: number | undefined) {
    this.remote = remembered();
  }

  get rate(): number {
    if (this.option !== undefined) return this.option;
    if (!this.asked) {
      this.asked = true;
      void this.client.transport?.settings().then((s) => {
        const r = s?.traces_sample_rate;
        if (typeof r !== "number" || !(r >= 0 && r <= 1)) return;
        this.remote = r;
        remember(r);
      });
    }
    return this.remote ?? DEFAULT_RATE;
  }

  /** Opens a page or screen; the one before ends. */
  page(o: SpanOptions & { start?: number }, done: (tx: Transaction) => void = (tx) => this.client.sendTransaction(tx)): Transaction | undefined {
    this.active?.finish();
    const tx = this.start(o, true, (t) => {
      if (this.active === t) this.active = undefined;
      done(t);
    });
    this.active = tx;
    this.current = tx && { trace_id: tx.traceId, span_id: tx.root.id };
    return tx;
  }

  /** A span of the page that is loading, or a transaction of its own. */
  span(o: SpanOptions, alone = o): Span | undefined {
    if (this.active) return this.active.root.startSpan(o);
    return this.start(alone, false, (t) => this.client.sendTransaction(t))?.root;
  }

  /** What an error is linked to: the page also after it has loaded. */
  link(): Ids | undefined {
    return this.current;
  }

  private start(o: SpanOptions & { start?: number }, idle: boolean, done: (tx: Transaction) => void): Transaction | undefined {
    const rate = this.client.transport ? this.rate : 0;
    return rate > 0 ? new Transaction(o, Math.random() < rate, idle, done) : undefined;
  }
}

// The setting arrives after the page has started, so it is kept for the next
// load in this tab. Storage may be missing or forbidden.
const storage = () => (globalThis as { sessionStorage?: Storage }).sessionStorage;

function remembered(): number | undefined {
  try {
    const raw = storage()?.getItem(RATE_KEY);
    const r = raw ? Number(raw) : NaN;
    return r >= 0 && r <= 1 ? r : undefined;
  } catch {
    return undefined;
  }
}

function remember(rate: number): void {
  try {
    storage()?.setItem(RATE_KEY, String(rate));
  } catch {
    // the next page asks again
  }
}
