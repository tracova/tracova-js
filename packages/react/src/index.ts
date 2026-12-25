import { Client, getClient, instrument, setClient, type Options as CoreOptions } from "@tracova/core";
import { contexts, fields, globalHandlers, lifecycle, navigation, navigationCrumbs } from "./browser";
import { clickCrumbs } from "./clicks";
import { pages } from "./pages";
import { replay } from "./replay";
import { visits } from "./visits";

export {
  addBreadcrumb, captureException, captureMessage, captureUserReport, flush, getVisitorId, logger, metrics, setAnalyticsConsent, setContext, setTag, setUser,
  startSpan, track,
} from "@tracova/core";
export type { Attachment, Attributes, Breadcrumb, CaptureContext, Level, MetricOptions, Span, SpanOptions, SpanStatus, TracovaEvent, User, UserReport } from "@tracova/core";
export { setRoute } from "./pages";
export { ErrorBoundary, type ErrorBoundaryProps, type FallbackProps } from "./boundary";
export { ReportProblem, type ReportProblemProps, type ReportWords } from "./report";

export interface Options extends CoreOptions {
  /** Record clicks, changed fields, console, network and navigation steps (default true). */
  breadcrumbs?: boolean;
  /** Count page visits for release health (default true; needs a release). */
  sessions?: boolean;
  /** Record sessions, or the time around errors, as the project's replay
   * settings in Tracova say (default false). Text and inputs are masked
   * unless they say otherwise. */
  replay?: boolean;
  /** Share of the recorded page loads to profile, 0 to 1 (default 0).
   * Chromium only, and the page must be served with the header
   * "Document-Policy: js-profiling". */
  profilesSampleRate?: number;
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
    const breadcrumbs = options.breadcrumbs !== false;
    const tracing = options.tracesSampleRate !== 0;
    undo = [globalHandlers(client)];
    const moved = breadcrumbs ? [navigationCrumbs(client)] : [];
    if (tracing) {
      const p = pages(client, options.profilesSampleRate); // before lifecycle: the page's data must be queued when that sends it
      undo.push(p.undo);
      moved.push(p.moved);
    }
    if (options.analytics) {
      const v = visits(client, options.analytics); // before lifecycle, too
      undo.push(v.undo);
      moved.push(v.moved);
    }
    if (options.replay) undo.push(replay(client));
    if (breadcrumbs) undo.push(clickCrumbs(client));
    undo.push(lifecycle(client, options.sessions !== false), navigation(...moved));
    if (breadcrumbs || tracing) undo.push(instrument(client, { breadcrumbs, tracing }));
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
