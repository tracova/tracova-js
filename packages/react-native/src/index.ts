import { Client, getClient, instrument, setClient, type Data, type Options as CoreOptions } from "@tracova/core";
import { contexts, frame, globalHandlers, lifecycle, storeOf, type Storage } from "./native";

export { addBreadcrumb, captureException, captureMessage, captureUserReport, flush, logger, metrics, setContext, setTag, setUser, startSpan } from "@tracova/core";
export type { Attachment, Attributes, Breadcrumb, CaptureContext, Level, MetricOptions, Span, SpanOptions, SpanStatus, TracovaEvent, User, UserReport } from "@tracova/core";
export { ErrorBoundary, type ErrorBoundaryProps, type FallbackProps } from "../../react/src/boundary";
export type { Storage } from "./native";

export interface Options extends CoreOptions {
  /** Keeps unsent events across restarts; pass AsyncStorage. Without it they
   * wait in memory only. */
  storage?: Storage;
  /** The app's version and build, e.g. from expo-application. */
  app?: { version?: string; build?: string };
  /** Record console, network and app-state steps (default true). */
  breadcrumbs?: boolean;
  /** Count uses of the app for release health (default true; needs a release). */
  sessions?: boolean;
}

let undo: (() => void)[] = [];
let route = "";

/** Call once, first thing in the entry file. Wrong options are printed,
 * never thrown. Errors in native code (Swift, Kotlin) are not caught. */
export function init(options: Options): void {
  try {
    void close(0);
    const app: Record<string, Data> = options.app ? { app: { app_version: options.app.version, app_build: options.app.build } } : {};
    const client = new Client(options, {
      sdkName: "tracova.javascript.react-native", platform: "react-native", frame,
      contexts: () => ({ ...contexts(), ...app }),
      fields: () => (route ? { transaction: route } : {}), ...(options.storage ? { store: storeOf(options.storage) } : {}),
    });
    setClient(client);
    if (!client.transport) return;
    undo = [globalHandlers(client), lifecycle(client, options.sessions !== false)];
    const breadcrumbs = options.breadcrumbs !== false;
    const tracing = options.tracesSampleRate !== 0;
    if (breadcrumbs || tracing) undo.push(instrument(client, { breadcrumbs, tracing }));
  } catch (err) {
    console.error(err);
  }
}

/** Says which screen is open, e.g. from React Navigation's onStateChange.
 * Its loading is timed with the requests it makes, and errors carry its name.
 * Give the route's name, not a title or an id. */
export function setRoute(name: string): void {
  const client = getClient();
  if (!client || name === route) return;
  route = name;
  client.tracing.page({ op: "navigation", name });
}

/** Stops the SDK. */
export async function close(timeout?: number): Promise<boolean> {
  undo.forEach((u) => u());
  undo = [];
  route = "";
  const client = getClient();
  setClient(undefined);
  return client ? client.close(timeout) : true;
}
