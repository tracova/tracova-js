import { Client, getClient, instrument, setClient, type Options as CoreOptions } from "@tracova/core";
import { contexts, fields, globalHandlers, lifecycle, navigation } from "./browser";

export { addBreadcrumb, captureException, captureMessage, flush, setContext, setTag, setUser } from "@tracova/core";
export type { Breadcrumb, CaptureContext, Level, TracovaEvent, User } from "@tracova/core";
export { ErrorBoundary, type ErrorBoundaryProps, type FallbackProps } from "./boundary";

export interface Options extends CoreOptions {
  /** Record console, network and navigation steps (default true). */
  breadcrumbs?: boolean;
  /** Count page visits for release health (default true; needs a release). */
  sessions?: boolean;
}

let undo: (() => void)[] = [];

/** Call once, before rendering. Wrong options are printed, never thrown: a
 * monitoring mistake must not take the application down. */
export function init(options: Options): void {
  try {
    void close(0);
    const inBrowser = typeof window !== "undefined" && typeof document !== "undefined";
    const client = new Client(options, { sdkName: "tracova.javascript.react", platform: "javascript", ...(inBrowser ? { contexts, fields } : {}) });
    setClient(client);
    if (!inBrowser || !client.transport) return;
    undo = [globalHandlers(client), lifecycle(client, options.sessions !== false)];
    if (options.breadcrumbs !== false) undo.push(instrument(client), navigation(client));
  } catch (err) {
    console.error(err);
  }
}

/** Stops the SDK and gives the browser its functions back. */
export async function close(timeout?: number): Promise<boolean> {
  undo.forEach((u) => u());
  undo = [];
  const client = getClient();
  setClient(undefined);
  return client ? client.close(timeout) : true;
}
