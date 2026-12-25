export type Level = "fatal" | "error" | "warning" | "info" | "debug";

export type Data = Record<string, unknown>;

export interface User {
  id?: string;
  email?: string;
  username?: string;
  [key: string]: unknown;
}

export interface Breadcrumb {
  timestamp?: string;
  type?: string;
  category?: string;
  level?: Level;
  message?: string;
  data?: Data;
}

export interface Frame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
}

export interface Exception {
  type: string;
  value: string;
  mechanism?: { type: string; handled: boolean };
  /** Oldest call first. */
  stacktrace?: { frames: Frame[] };
}

export interface TracovaEvent {
  event_id: string;
  timestamp: string;
  level: Level;
  platform: string;
  message?: string;
  environment?: string;
  release?: string;
  dist?: string;
  transaction?: string;
  /** The cause first, the thrown error last. */
  exception?: Exception[];
  user?: User;
  tags?: Record<string, string>;
  contexts?: Record<string, Data>;
  breadcrumbs?: Breadcrumb[];
  request?: { url: string; headers?: Record<string, string> };
  /** Replaces the server's grouping when set. */
  fingerprint?: string[];
}

/** A file sent with an event, at most 640 KiB. In JSON the server filters
 * secret keys; every other content is stored as it is. */
export interface Attachment {
  filename: string;
  /** Default "text/plain" for text, else "application/octet-stream". */
  contentType?: string;
  data: string | Uint8Array | ArrayBuffer;
  /** "screenshot" shows an image beside the error. */
  type?: "attachment" | "screenshot";
}

/** What one capture adds to the scope. */
export interface CaptureContext {
  /** Files sent with this event only. */
  attachments?: Attachment[];
  level?: Level;
  tags?: Record<string, string>;
  contexts?: Record<string, Data>;
  mechanism?: { type: string; handled: boolean };
}

export interface Options {
  /** The project key's address. Without one, nothing is sent. */
  dsn?: string;
  /** Default "production". */
  environment?: string;
  /** Needed for source maps and release health. */
  release?: string;
  /** Build of the release; must equal the one source maps are uploaded with. */
  dist?: string;
  /** Share of events to send, 0 to 1. The project's own rate applies after it. */
  sampleRate?: number;
  /** Share of traces to record, 0 to 1. Default: the project's setting in
   * Tracova. 0 turns tracing off. */
  tracesSampleRate?: number;
  /** Servers besides the page's own origin that get the trace header:
   * beginnings of addresses, or patterns. They must allow the header
   * "traceparent" (CORS). */
  tracePropagationTargets?: (string | RegExp)[];
  /** Names this application in the log explorer. */
  service?: string;
  /** Change an event, or return null to drop it. Secrets are filtered after it. */
  beforeSend?: (event: TracovaEvent) => TracovaEvent | null;
  /** The application's state when an error happens, e.g. () => store.getState().
   * Shown beside the error; secrets are filtered. Leave personal data out. */
  snapshot?: () => Data | undefined;
  /** Count visits, clicks and actions (default false). It keeps a random id
   * in the browser or app, for which many countries want the visitor's
   * consent: with waitForConsent nothing is stored and no visit is sent until
   * setAnalyticsConsent(true). */
  analytics?: boolean | { waitForConsent?: boolean };
  /** Extra key fragments whose values are never sent. */
  scrubKeys?: string[];
  /** Print the SDK's own problems to the console. */
  debug?: boolean;
}

/** What a user writes in "Report a problem". */
export interface UserReport {
  message: string;
  /** Default "problem". */
  kind?: "problem" | "question";
  /** How the team can answer, if the person wants that. */
  name?: string;
  email?: string;
  phone?: string;
  /** The event it is about, e.g. from an ErrorBoundary's fallback. Default:
   * the last error of the past ten minutes. */
  eventId?: string;
}

/** Where unsent items wait across restarts (React Native). */
export interface QueueStore {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
}

/** Takes part in what a client sends, e.g. session replay. */
export interface Integration {
  /** May change an event before beforeSend sees it. */
  event?(event: TracovaEvent): void;
  /** The event is on its way. */
  queued?(event: TracovaEvent): void;
  breadcrumb?(breadcrumb: Breadcrumb): void;
  /** A user reports something: returns the id of the replay that shows it, and keeps that replay. */
  reported?(): string | undefined;
}

/** What a platform package adds to the core. */
export interface Platform {
  sdkName: string;
  /** Event platform, e.g. "javascript". */
  platform: string;
  /** Contexts read when an event is captured. */
  contexts?: () => Record<string, Data>;
  /** Fields read when an event is captured. */
  fields?: () => Partial<TracovaEvent>;
  frame?: (frame: Frame) => Frame;
  store?: QueueStore;
}
