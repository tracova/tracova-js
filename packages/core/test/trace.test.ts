import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { instrument, logger, routeOf, setClient, startSpan } from "../src";
import { client, fakeServer } from "./helpers";

let undo = () => {};
beforeEach(() => void vi.useRealTimers());
afterEach(() => {
  undo();
  undo = () => {};
  setClient(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("names routes without ids", () => {
  expect(["/orders/1234?x=1", "/u/3f2504e0-4f89-41d3-9a0c-0305e82c3301/edit", "https://a:b@h.io/v1/items/5f43c1a9b0", "/pricing/enterprise", "/deadbeef-cafe", "/blog/how-to-write-a-good-test"].map(routeOf))
    .toEqual(["/orders/:id", "/u/:id/edit", "https://h.io/v1/items/:id", "/pricing/enterprise", "/deadbeef-cafe", "/blog/how-to-write-a-good-test"]);
});

it("ends a page a second after its last work, and times it without the wait", async () => {
  vi.useFakeTimers();
  const srv = fakeServer();
  const c = client({ tracesSampleRate: 1 });
  c.setUser({ id: "u1" });
  const page = c.tracing.page({ op: "pageload", name: "/orders" })!;
  const loaded = page.hold();
  await vi.advanceTimersByTimeAsync(5000);
  const a = page.root.startSpan({ op: "ui.render", name: "Cart" });
  const inner = a.startSpan({ op: "db", name: "read" });
  inner.setData("api_token", "s3cret");
  loaded();
  await vi.advanceTimersByTimeAsync(3000);
  inner.end();
  a.end();
  a.end();
  expect(c.tracing.active).toBe(page);
  c.captureMessage("while loading");
  await vi.advanceTimersByTimeAsync(1100);
  expect(c.tracing.active).toBeUndefined();
  c.captureMessage("after loading");
  await vi.advanceTimersByTimeAsync(100);
  const [tx] = srv.of("transaction");
  expect(tx).toMatchObject({ transaction: "/orders", release: "1.0", user: { id: "u1" }, contexts: { trace: { trace_id: page.traceId, op: "pageload", status: "ok" } } });
  expect(tx.timestamp - tx.start_timestamp).toBeCloseTo(8, 1);
  expect(tx.spans.map((s: any) => [s.op, s.parent_span_id])).toEqual([["db", a.id], ["ui.render", page.root.id]]);
  expect(JSON.stringify(tx)).not.toContain("s3cret");
  expect(srv.of("event").map((e) => e.contexts.trace)).toEqual([1, 2].map(() => ({ trace_id: page.traceId, span_id: page.root.id })));
});

it("ends a page that never rests after 30 seconds", async () => {
  vi.useFakeTimers();
  const srv = fakeServer();
  const c = client({ tracesSampleRate: 1 });
  c.tracing.page({ op: "pageload", name: "/" })!.root.startSpan({ op: "http.client", name: "GET /stream" });
  await vi.advanceTimersByTimeAsync(31_000);
  expect(srv.of("transaction")).toHaveLength(1);
});

it("follows the project's rate, and asks for it once", async () => {
  const srv = fakeServer(undefined, { traces_sample_rate: 0 });
  const c = client();
  expect(srv.fetch).not.toHaveBeenCalled();
  c.tracing.page({ op: "pageload", name: "/" });
  await vi.waitFor(() => expect(c.tracing.rate).toBe(0));
  expect(c.tracing.page({ op: "navigation", name: "/b" })).toBeUndefined();
  expect(srv.fetch).toHaveBeenCalledTimes(1);
  expect(() => client({ tracesSampleRate: 2 })).toThrow("tracesSampleRate");
});

it("times requests and sends the trace to the application's own servers only", async () => {
  const srv = fakeServer();
  const seen: [string, string | null, string | null][] = [];
  const ours = globalThis.fetch;
  vi.stubGlobal("location", { origin: "https://shop.test" });
  vi.stubGlobal("fetch", async (input: any, init: any) => {
    if (String(input).includes("tracova.test")) return ours(input, init);
    const h = new Headers(init?.headers);
    seen.push([String(input.url ?? input), h.get("traceparent"), h.get("x-a")]);
    if (String(input).includes("down")) throw new TypeError("offline");
    return new Response("", { status: String(input.url ?? input).includes("missing") ? 404 : 200 });
  });
  const c = client({ tracesSampleRate: 1, tracePropagationTargets: ["https://api.test/"] });
  undo = instrument(c, { breadcrumbs: true, tracing: true });
  const page = c.tracing.page({ op: "pageload", name: "/" })!;
  await fetch("/orders/7?token=s3cret", { method: "post", headers: { "X-A": "1" } });
  await fetch(new Request("https://api.test/missing", { headers: { "X-A": "2" } }));
  await fetch("https://other.test/x");
  await fetch("https://shop.test.evil.test/x");
  await expect(fetch("/down")).rejects.toThrow("offline");
  await fetch("/mine", { headers: { traceparent: "own" } });
  page.finish();
  await fetch("/items/99"); // a click after the page has loaded
  await c.flush();
  const [first, later] = srv.of("transaction");
  const spans = first.spans;
  expect(spans.map((s: any) => [s.description, s.status])).toEqual([
    ["POST /orders/7", "ok"], ["GET https://api.test/missing", "not_found"], ["GET https://other.test/x", "ok"],
    ["GET https://shop.test.evil.test/x", "ok"], ["GET /down", "internal_error"], ["GET /mine", "ok"],
  ]);
  const header = (i: number) => `00-${page.traceId}-${spans[i].span_id}-01`;
  expect(seen.map((s) => s[1])).toEqual([header(0), header(1), null, null, header(4), "own", expect.stringMatching(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)]);
  expect(seen.slice(0, 2).map((s) => s[2])).toEqual(["1", "2"]);
  expect(later).toMatchObject({ transaction: "GET /items/:id", contexts: { trace: { op: "http.client" } } });
  expect(later.contexts.trace.trace_id).not.toBe(page.traceId);
  expect(JSON.stringify(srv.items)).not.toContain("s3cret");
});

it("sends no spans and passes the decision on when a trace is not sampled", async () => {
  const srv = fakeServer();
  const c = client({ tracesSampleRate: 0.5 });
  vi.spyOn(Math, "random").mockReturnValue(0.9);
  const page = c.tracing.page({ op: "pageload", name: "/" })!;
  expect(page.root.startSpan({ op: "a", name: "b" }).traceparent).toMatch(/-00$/);
  page.finish();
  await c.flush();
  vi.restoreAllMocks();
  expect(srv.of("transaction")).toHaveLength(0);
});

it("times functions, and works without init", async () => {
  expect(startSpan({ op: "a", name: "b" }, () => 7)).toBe(7);
  const srv = fakeServer();
  setClient(client({ tracesSampleRate: 1 }));
  expect(await startSpan({ op: "job", name: "sync" }, async (s) => {
    s.startSpan({ op: "db", name: "read" }).end();
    return 1;
  })).toBe(1);
  expect(() => startSpan({ op: "job", name: "bad" }, () => { throw new Error("x"); })).toThrow("x");
  await expect(startSpan({ op: "job", name: "worse" }, () => Promise.reject(new Error("y")))).rejects.toThrow("y");
  await vi.waitFor(() => expect(srv.of("transaction").map((t) => [t.transaction, t.contexts.trace.status, t.spans.length]))
    .toEqual([["sync", "ok", 1], ["bad", "internal_error", 0], ["worse", "internal_error", 0]]));
});

it("collects log lines into one request, linked to the page", async () => {
  const srv = fakeServer();
  const c = client({ tracesSampleRate: 1, service: "shop-web" });
  setClient(c);
  c.setUser({ id: "u1" });
  const page = c.tracing.page({ op: "pageload", name: "/" })!;
  logger.info("cart opened", { items: 2, password: "s3cret" });
  logger.error("payment refused");
  expect(srv.of("log")).toHaveLength(0);
  await c.flush();
  expect(srv.of("log")).toMatchObject([{ service: "shop-web", release: "1.0", environment: "production", items: [
    { level: "info", body: "cart opened", trace_id: page.traceId, user: { id: "u1" }, attributes: { items: 2, password: "[Filtered]" } },
    { level: "error", body: "payment refused" },
  ] }]);
  for (let i = 0; i < 100; i++) logger.debug("x");
  await vi.waitFor(() => expect(srv.of("log")).toHaveLength(2)); // full: not after five seconds
});

it("gives an error the room of a waiting log or trace", async () => {
  let up: () => void = () => {};
  const wait = new Promise<void>((r) => (up = r));
  const srv = fakeServer();
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (...a: Parameters<typeof fetch>) => (await wait, real(...a)));
  const c = client({ release: undefined });
  for (let i = 0; i < 100; i++) c.transport!.add("trace", "transaction", `{"n":${i}}`);
  expect(c.transport!.add("trace", "transaction", "{}")).toBe(false);
  expect(c.captureMessage("important")).not.toBe("");
  up();
  await c.flush();
  expect(srv.of("event")).toHaveLength(1);
  expect(srv.of("transaction")).toHaveLength(99);
  expect(srv.of("client_report").flatMap((r) => r.discarded_events)).toEqual([{ reason: "queue_overflow", category: "trace", quantity: 2 }]);
});
