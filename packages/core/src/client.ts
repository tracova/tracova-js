import { parseDsn } from "./dsn";
import { uuid } from "./id";
import { createScrubber, type Scrubber } from "./scrub";
import { exceptionsOf } from "./stack";
import { Session } from "./session";
import { Transport } from "./transport";
import type { Breadcrumb, CaptureContext, Data, Level, Options, Platform, TracovaEvent, User } from "./types";

export const VERSION = "0.1.0";

const MAX_BREADCRUMBS = 100;
const MAX_EVENT_CHARS = 400_000; // the server takes 512 KiB
// A render loop can throw thousands of errors a second.
const BURST = 30;
const BURST_WINDOW = 10_000;

/** Holds the scope of an application and sends its events. */
export class Client {
  readonly scrub: Scrubber;
  readonly transport: Transport | undefined;
  private user: User | undefined;
  private tags: Record<string, string> = {};
  private contexts: Record<string, Data> = {};
  private breadcrumbs: Breadcrumb[] = [];
  private seen = new WeakSet<object>();
  private recent: number[] = [];
  private session: Session | undefined;

  constructor(readonly options: Options, private readonly platform: Platform) {
    this.scrub = createScrubber(options.scrubKeys);
    const rate = options.sampleRate;
    if (rate !== undefined && !(rate >= 0 && rate <= 1)) throw new Error("tracova: sampleRate must be between 0 and 1");
    if (!options.dsn) {
      this.log("no DSN: nothing will be sent");
      return;
    }
    this.transport = new Transport({
      dsn: parseDsn(options.dsn), sdk: { name: platform.sdkName, version: VERSION }, log: this.log, ...(platform.store ? { store: platform.store } : {}),
    });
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
    this.breadcrumbs.push(this.scrub.value({ timestamp: new Date().toISOString(), ...b }) as Breadcrumb);
    if (this.breadcrumbs.length > MAX_BREADCRUMBS) this.breadcrumbs.shift();
  }

  /** Starts counting this use of the application for release health. */
  startSession(): Session | undefined {
    const { release, environment = "production" } = this.options;
    if (!release || !this.transport) return undefined;
    this.session?.end();
    this.session = new Session({ release, environment }, this.user?.id, (s) => this.transport!.add("session", "session", s));
    return this.session;
  }

  flush(timeout = 2000): Promise<boolean> {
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

  // Nothing here may break the application: a bug, also in beforeSend, only
  // loses the event.
  private capture(build: () => Partial<TracovaEvent> & { level: Level }, context: CaptureContext): string {
    const transport = this.transport;
    if (!transport) return "";
    try {
      const { fields, contexts, platform } = this.platform;
      const o = this.options;
      const base = build();
      let event: TracovaEvent | null = {
        event_id: uuid().replace(/-/g, ""), timestamp: new Date().toISOString(), platform,
        environment: o.environment ?? "production", ...(o.release ? { release: o.release } : {}), ...(o.dist ? { dist: o.dist } : {}),
        ...fields?.(), ...base,
        ...(this.user ? { user: this.user } : {}),
        tags: { ...this.tags, ...context.tags },
        contexts: { ...contexts?.(), ...this.contexts, ...context.contexts },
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
      if (o.beforeSend && !(event = o.beforeSend(event))) {
        transport.discard("before_send", "error");
        return "";
      }
      let payload = JSON.stringify(this.scrub.event(event));
      if (payload.length > MAX_EVENT_CHARS) {
        this.log("event too large: sent without breadcrumbs and contexts");
        payload = JSON.stringify(this.scrub.event({ ...event, breadcrumbs: [], contexts: {} }));
      }
      if (payload.length > MAX_EVENT_CHARS) {
        transport.discard("too_large", "error");
        return "";
      }
      return transport.add("error", "event", payload, event.event_id) ? event.event_id : "";
    } catch (err) {
      this.log("event lost", err);
      return "";
    }
  }
}

// Taken before console breadcrumbs wrap it.
const originalWarn = typeof console === "undefined" ? () => {} : console.warn.bind(console);
