import type { Client } from "./client";
import type { Attributes, MetricOptions } from "./metrics";
import { Transaction, type Span, type SpanOptions } from "./trace";
import type { Breadcrumb, CaptureContext, Data, Level, User, UserReport } from "./types";

// Kept on globalThis: a bundle may hold this module twice (ESM and CJS).
const slot = Symbol.for("tracova.client");
const g = globalThis as unknown as Record<symbol, Client | undefined>;

export const getClient = (): Client | undefined => g[slot];

export const setClient = (client: Client | undefined): void => {
  g[slot] = client;
};

/** Reports anything thrown; returns the event id, or "" when nothing is sent. */
export const captureException = (thrown: unknown, context?: CaptureContext): string => getClient()?.captureException(thrown, context) ?? "";

/** Reports a message (level info unless given). */
export const captureMessage = (message: string, context?: CaptureContext | Level): string => getClient()?.captureMessage(message, context) ?? "";

/** Sends what a user wrote in "Report a problem" to your team's inbox, with
 * the release, the page, the last error and the replay. Returns the report's
 * id, or "" when nothing is sent. */
export const captureUserReport = (report: UserReport): string => getClient()?.captureUserReport(report) ?? "";

/** Says who is using the application; null after sign-out. */
export const setUser = (user: User | null): void => getClient()?.setUser(user);

/** Adds a short searchable value to later events. */
export const setTag = (key: string, value: string): void => getClient()?.setTag(key, value);

/** Attaches structured data to later events; null removes it. */
export const setContext = (name: string, data: Data | null): void => getClient()?.setContext(name, data);

/** Records a step; the latest 100 travel with the next event. */
export const addBreadcrumb = (breadcrumb: Breadcrumb): void => getClient()?.addBreadcrumb(breadcrumb);

/** Times fn, a function or an async one, as part of the page or screen that
 * is loading, or as a transaction of its own. A thrown error marks it as
 * failed and goes on. For work inside it use span.startSpan(…).end(). */
export function startSpan<T>(options: SpanOptions, fn: (span: Span) => T): T {
  const span = getClient()?.tracing.span(options) ?? new Transaction(options, false, false, () => {}).root;
  const failed = (err: unknown): never => {
    span.setStatus("internal_error");
    span.end();
    throw err;
  };
  let result: T;
  try {
    result = fn(span);
  } catch (err) {
    return failed(err);
  }
  if (typeof (result as { then?: unknown } | null | undefined)?.then !== "function") {
    span.end();
    return result;
  }
  return (result as unknown as Promise<unknown>).then((v) => {
    span.end();
    return v;
  }, failed) as unknown as T;
}

const line = (level: Level) => (message: string, attributes?: Data): void => getClient()?.logLine(level, message, attributes);

/** Sends lines to Tracova's log explorer, a few seconds later in one request.
 * They are not printed, and an error line is not an issue. */
export const logger = { debug: line("debug"), info: line("info"), warn: line("warning"), error: line("error") };

/** Counts and measures. Every combination of attribute values is a series of
 * its own: use values from a short list, never ids or personal data. */
export const metrics = {
  /** Adds to a counter: metrics.count("cart.items_added", 1, { source: "search" }). */
  count: (name: string, value = 1, attributes?: Attributes): void => getClient()?.metrics.add("count", name, value, { attributes }),
  /** A value that goes up and down; the latest of each minute is kept. */
  gauge: (name: string, value: number, options?: MetricOptions): void => getClient()?.metrics.add("gauge", name, value, options),
  /** One of many values whose spread matters, e.g. a duration. */
  distribution: (name: string, value: number, options?: MetricOptions): void => getClient()?.metrics.add("distribution", name, value, options),
};

/** Counts an action that matters on the open page or screen, such as
 * track("signup"). Use a few fixed names, never ids or personal data. */
export const track = (action: string): void => getClient()?.visits?.track(action);

/** Says whether the visitor agreed to be counted. Call it on every start,
 * after init. false also deletes the visitor's id. */
export const setAnalyticsConsent = (agreed: boolean): void => getClient()?.visits?.consent(agreed);

/** The visitor's random id, for somebody who asks to have their visits
 * deleted; undefined when there is none. */
export const getVisitorId = (): string | undefined => getClient()?.visits?.visitorId;

/** Resolves true once everything is sent, false after timeout ms. */
export const flush = (timeout?: number): Promise<boolean> => getClient()?.flush(timeout) ?? Promise.resolve(true);
