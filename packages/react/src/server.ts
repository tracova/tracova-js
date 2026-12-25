import { isBot, parseDsn, routeOf, uuid, VERSION } from "@tracova/core";

// For the server that answers a page: crawlers such as GPTBot never run its
// JavaScript, so only the server sees them. Nothing here needs React, Node or
// a browser.

export interface ReportOptions {
  /** The same DSN as in the browser. Without one, nothing is sent. */
  dsn: string | undefined;
  /** Default "production". */
  environment?: string;
  release?: string;
  /** Print the reasons why a report was not sent. */
  debug?: boolean;
}

export interface ReportBotOptions extends ReportOptions {
  /** The answer's HTTP status, if it is known. */
  status?: number;
  /** Keeps a serverless function alive until the report is sent, e.g.
   * (p) => ctx.waitUntil(p). */
  waitUntil?: (report: Promise<unknown>) => void;
}

/** What is read of a request: a standard Request has it. */
export interface BotRequestLike {
  url: string;
  method: string;
  headers: { get(name: string): string | null };
}

// What a page loads is not a page, and a bot can ask for thousands of these.
const ASSET = /\.(js|mjs|css|map|json|png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|wasm|mp4|webm|mp3|webmanifest)$/i;
// A flood of bots must not become a flood of requests from this server.
const MAX_SENDING = 10;
const TIMEOUT = 5000;

let sending = 0;
let heldUntil = 0;

/** Tells Tracova about the request when a bot sent it, by its User-Agent.
 * Returns whether it is a bot's. A person's request is never reported. It
 * does not wait and never throws. */
export function reportBot(request: BotRequestLike, options: ReportBotOptions): boolean {
  try {
    const url = new URL(request.url, "http://unknown");
    return report({ userAgent: request.headers.get("user-agent"), path: url.pathname, host: url.host === "unknown" ? (request.headers.get("host") ?? "") : url.host, method: request.method }, options);
  } catch (err) {
    if (options?.debug) console.warn("[tracova]", err);
    return false;
  }
}

interface NodeRequest {
  method?: string;
  url?: string;
  /** Express: the address before routers changed it. */
  originalUrl?: string;
  headers: Record<string, string | string[] | undefined>;
}
interface NodeResponse {
  statusCode: number;
  once(event: "finish", listener: () => void): unknown;
}

/** The same for Express and what works like it. Use it before the routes. */
export function botMiddleware(options: ReportOptions): (req: NodeRequest, res: NodeResponse, next: (err?: unknown) => void) => void {
  return (req, res, next) => {
    try {
      const { headers, method = "GET" } = req;
      const [path = "/"] = (req.originalUrl ?? req.url ?? "/").split(/[?#]/);
      const userAgent = one(headers["user-agent"]);
      if (!userAgent || isBot(userAgent)) res.once("finish", () => report({ userAgent, path, host: one(headers.host), method }, { ...options, status: res.statusCode }));
    } catch (err) {
      if (options?.debug) console.warn("[tracova]", err);
    }
    next();
  };
}

const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";

function report(r: { userAgent: string | null; path: string; host: string; method: string }, o: ReportBotOptions): boolean {
  const user_agent = r.userAgent ?? "";
  if (user_agent && !isBot(user_agent)) return false; // a browser always has a name
  const failed = (err: unknown) => {
    if (o.debug) console.warn("[tracova] bot not reported:", err);
  };
  try {
    if (!o.dsn || ASSET.test(r.path)) return true;
    const { base, key } = parseDsn(o.dsn);
    if (sending >= MAX_SENDING || Date.now() < heldUntil) {
      failed("too many at once");
      return true;
    }
    const sdk = { name: "tracova.javascript.server", version: VERSION };
    const now = new Date().toISOString();
    const body = [{ sent_at: now, sdk }, { type: "bot_request" }, {
      request_id: uuid(), timestamp: now, seen_by: "server", user_agent: user_agent.slice(0, 512), host: r.host, page: routeOf(r.path),
      method: r.method, status: o.status, environment: o.environment ?? "production", release: o.release,
    }].map((l) => JSON.stringify(l)).join("\n") + "\n";
    sending++;
    const sent = post(`${base}/envelope?key=${encodeURIComponent(key)}&sdk=${encodeURIComponent(`${sdk.name}/${sdk.version}`)}`, body)
      .catch(failed)
      .then(() => void sending--);
    o.waitUntil?.(sent);
  } catch (err) {
    failed(err);
  }
  return true;
}

async function post(url: string, body: string): Promise<void> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body, signal: abort.signal });
    // "<seconds>:<category>:<reason>, …" on an answer that was accepted
    const limited = /(\d+):bot:/.exec(res.headers.get("X-Tracova-Rate-Limits") ?? "")?.[1] ?? (res.status === 429 ? res.headers.get("Retry-After") : null);
    if (limited) heldUntil = Date.now() + Math.min(Number.parseInt(limited, 10) || 1, 3600) * 1000;
    if (!res.ok) throw new Error(`the server answered ${res.status}`);
    await res.text(); // frees the connection
  } finally {
    clearTimeout(timer);
  }
}
