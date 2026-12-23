import type { Client } from "./client";
import { Transaction, type Span, type SpanOptions } from "./trace";
import type { Breadcrumb, CaptureContext, Data, Level, User } from "./types";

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

/** Resolves true once everything is sent, false after timeout ms. */
export const flush = (timeout?: number): Promise<boolean> => getClient()?.flush(timeout) ?? Promise.resolve(true);
