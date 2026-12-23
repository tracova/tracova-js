import type { Client } from "./client";
import { httpStatus, routeOf, withoutQuery, type Span } from "./trace";

type Undo = () => void;

export interface NetworkOptions {
  breadcrumbs: boolean;
  tracing: boolean;
}

interface Watched {
  /** The traceparent to send, if the address may have it. */
  header: string | undefined;
  done(status: number | undefined, cancelled?: boolean): void;
}

function safely(f: () => void): void {
  try {
    f();
  } catch {
    // monitoring a request is never worth breaking it
  }
}

/** Watches fetch and XMLHttpRequest: a breadcrumb and a span for each, and
 * the trace sent on to the application's own servers. */
export function network(client: Client, o: NetworkOptions): Undo {
  const g = globalThis as { fetch?: typeof fetch; XMLHttpRequest?: typeof XMLHttpRequest };
  const undo: Undo[] = [];
  // React Native builds fetch on XMLHttpRequest: count such a request once.
  let insideFetch = false;

  const watch = (method: string, url: string): Watched | undefined => {
    if (!url || client.transport?.owns(url)) return undefined;
    const started = Date.now();
    method = method.toUpperCase();
    let span: Span | undefined;
    if (o.tracing) {
      safely(() => {
        span = client.tracing.span({ op: "http.client", name: `${method} ${withoutQuery(url)}` }, { op: "http.client", name: `${method} ${routeOf(url)}` });
        span?.setData("http.request.method", method);
      });
    }
    return {
      header: span && ownServer(url, client.options.tracePropagationTargets) ? span.traceparent : undefined,
      done: (status, cancelled = false) =>
        safely(() => {
          span?.setStatus(cancelled ? "cancelled" : httpStatus(status));
          if (status) span?.setData("http.response.status_code", status);
          span?.end();
          if (!o.breadcrumbs) return;
          client.addBreadcrumb({
            type: "http", category: "fetch", level: status === undefined || status >= 500 ? "error" : status >= 400 ? "warning" : "info",
            data: { method, url: client.scrub.url(url), duration_ms: Date.now() - started, ...(status ? { status_code: status } : { failed: true }) },
          });
        }),
    };
  };

  const originalFetch = g.fetch;
  if (typeof originalFetch === "function") {
    const wrapped: typeof fetch = function (this: unknown, input, init) {
      let w: Watched | undefined;
      let sent = init;
      safely(() => {
        const req = typeof input === "object" && "url" in input ? input : undefined;
        w = watch(init?.method ?? req?.method ?? "GET", req ? req.url : String(input));
        if (w?.header) {
          const headers = new Headers(init?.headers ?? req?.headers);
          if (!headers.has("traceparent")) headers.set("traceparent", w.header);
          sent = { ...init, headers };
        }
      });
      insideFetch = true;
      let p: Promise<Response>;
      try {
        p = originalFetch.call(this ?? globalThis, input, sent);
      } finally {
        insideFetch = false;
      }
      return p.then(
        (res) => {
          w?.done(res.status || undefined);
          return res;
        },
        (err) => {
          w?.done(undefined, (err as { name?: string } | null)?.name === "AbortError");
          throw err;
        },
      );
    };
    g.fetch = wrapped;
    undo.push(() => {
      if (g.fetch === wrapped) g.fetch = originalFetch;
    });
  }

  const proto = g.XMLHttpRequest?.prototype;
  if (proto) {
    const { open, send, setRequestHeader } = proto;
    const requests = new WeakMap<XMLHttpRequest, { method: string; url: string; traced: boolean }>();
    const newOpen = function (this: XMLHttpRequest, ...args: unknown[]) {
      if (!insideFetch) safely(() => requests.set(this, { method: String(args[0]), url: String(args[1]), traced: false }));
      return (open as (...a: unknown[]) => void).apply(this, args);
    };
    const newHeader = function (this: XMLHttpRequest, name: string, value: string) {
      const r = requests.get(this);
      if (r && String(name).toLowerCase() === "traceparent") r.traced = true;
      return setRequestHeader.call(this, name, value);
    };
    const newSend = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const r = requests.get(this);
      if (r) {
        safely(() => {
          const w = watch(r.method, r.url);
          if (!w) return;
          let aborted = false;
          this.addEventListener("abort", () => (aborted = true));
          this.addEventListener("loadend", () => w.done(this.status || undefined, aborted));
          if (w.header && !r.traced) setRequestHeader.call(this, "traceparent", w.header);
        });
      }
      return send.call(this, body);
    };
    proto.open = newOpen as typeof open;
    proto.setRequestHeader = newHeader;
    proto.send = newSend;
    undo.push(() => {
      if (proto.open === (newOpen as typeof open)) proto.open = open;
      if (proto.setRequestHeader === newHeader) proto.setRequestHeader = setRequestHeader;
      if (proto.send === newSend) proto.send = send;
    });
  }
  return () => undo.forEach((u) => u());
}

/** A header another origin has not allowed makes the browser refuse the
 * request, so only the page's own origin gets it without being named. */
function ownServer(url: string, targets: (string | RegExp)[] = []): boolean {
  if (targets.some((t) => (typeof t === "string" ? url.startsWith(t) : t.test(url)))) return true;
  const page = (globalThis as { location?: { origin?: string } }).location?.origin;
  if (!page || page === "null") return false;
  return /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url) ? url === page || url.startsWith(`${page}/`) : true;
}
