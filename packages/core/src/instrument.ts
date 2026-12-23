import type { Client } from "./client";
import type { Breadcrumb, Level } from "./types";

type Undo = () => void;

/** Adds console, fetch and XMLHttpRequest breadcrumbs; returns the undo. */
export function instrument(client: Client): Undo {
  const undo = [consoleCrumbs(client), networkCrumbs(client)];
  return () => undo.forEach((u) => u());
}

function safely(f: () => void): void {
  try {
    f();
  } catch {
    // a breadcrumb is never worth breaking the application
  }
}

function consoleCrumbs(client: Client): Undo {
  if (typeof console === "undefined") return () => {};
  const levels: Record<"info" | "log" | "warn" | "error", Level> = { info: "info", log: "info", warn: "warning", error: "error" };
  const undo = (Object.keys(levels) as (keyof typeof levels)[]).map((name) => {
    const original = console[name];
    if (typeof original !== "function") return () => {};
    let inside = false;
    const wrapped = (...args: unknown[]) => {
      if (!inside) {
        inside = true;
        safely(() => client.addBreadcrumb({ type: "log", category: "console", level: levels[name], message: args.map((a) => text(client, a)).join(" ").slice(0, 1000) }));
        inside = false;
      }
      original.apply(console, args);
    };
    console[name] = wrapped;
    return () => {
      if (console[name] === wrapped) console[name] = original;
    };
  });
  return () => undo.forEach((u) => u());
}

function text(client: Client, v: unknown): string {
  if (typeof v === "string") return v;
  const safe = client.scrub.value(v);
  return typeof safe === "string" ? safe : JSON.stringify(safe) ?? "undefined";
}

function networkCrumbs(client: Client): Undo {
  const g = globalThis as { fetch?: typeof fetch; XMLHttpRequest?: typeof XMLHttpRequest };
  const undo: Undo[] = [];
  // React Native builds fetch on XMLHttpRequest: count such a request once.
  let insideFetch = false;

  const record = (method: string, url: string, started: number, status: number | undefined) =>
    safely(() => {
      if (client.transport?.owns(url)) return;
      const crumb: Breadcrumb = {
        type: "http", category: "fetch", level: status === undefined || status >= 500 ? "error" : status >= 400 ? "warning" : "info",
        data: { method: method.toUpperCase(), url: client.scrub.url(url), duration_ms: Date.now() - started, ...(status ? { status_code: status } : { failed: true }) },
      };
      client.addBreadcrumb(crumb);
    });

  const originalFetch = g.fetch;
  if (typeof originalFetch === "function") {
    const wrapped: typeof fetch = function (this: unknown, input, init) {
      const started = Date.now();
      let url = "";
      let method = "GET";
      safely(() => {
        const req = typeof input === "object" && "url" in input ? input : undefined;
        url = req ? req.url : String(input);
        method = init?.method ?? req?.method ?? "GET";
      });
      insideFetch = true;
      let p: Promise<Response>;
      try {
        p = originalFetch.call(this ?? globalThis, input, init);
      } finally {
        insideFetch = false;
      }
      return p.then(
        (res) => {
          record(method, url, started, res.status);
          return res;
        },
        (err) => {
          record(method, url, started, undefined);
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
    const { open, send } = proto;
    const requests = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
    const newOpen = function (this: XMLHttpRequest, ...args: unknown[]) {
      if (!insideFetch) safely(() => requests.set(this, { method: String(args[0]), url: String(args[1]) }));
      return (open as (...a: unknown[]) => void).apply(this, args);
    };
    const newSend = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const req = requests.get(this);
      if (req) {
        const started = Date.now();
        safely(() => this.addEventListener("loadend", () => record(req.method, req.url, started, this.status || undefined)));
      }
      return send.call(this, body);
    };
    proto.open = newOpen as typeof open;
    proto.send = newSend;
    undo.push(() => {
      if (proto.open === (newOpen as typeof open)) proto.open = open;
      if (proto.send === newSend) proto.send = send;
    });
  }
  return () => undo.forEach((u) => u());
}
