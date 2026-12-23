import type { Client } from "./client";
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

/** Resolves true once everything is sent, false after timeout ms. */
export const flush = (timeout?: number): Promise<boolean> => getClient()?.flush(timeout) ?? Promise.resolve(true);
