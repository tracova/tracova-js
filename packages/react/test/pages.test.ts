// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer, parse } from "../../core/test/helpers";
import { captureMessage, close, flush, init, setRoute } from "../src";

type Entry = Record<string, unknown>;
let observers: { type: string; cb: (l: { getEntries(): Entry[] }) => void }[];
const emit = (type: string, ...entries: Entry[]) => observers.filter((o) => o.type === type).forEach((o) => o.cb({ getEntries: () => entries }));
const show = (state: string) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  observers = [];
  vi.stubGlobal("PerformanceObserver", class {
    static supportedEntryTypes = ["paint", "largest-contentful-paint", "layout-shift", "event"];
    constructor(private cb: (l: { getEntries(): Entry[] }) => void) {}
    observe(o: { type: string }) { observers.push({ type: o.type, cb: this.cb }); }
    takeRecords() { return []; }
    disconnect() {}
  });
  history.replaceState({}, "", "/orders/1234");
});
afterEach(async () => {
  await close(0);
  Reflect.deleteProperty(document, "visibilityState");
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("sends the page load with its vitals when the page is left", async () => {
  fakeServer();
  const beacons: string[] = [];
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (_u: string, b: string) => beacons.push(b) > 0 });
  init({ dsn: DSN, tracesSampleRate: 1 });
  emit("paint", { name: "first-paint", startTime: 90 }, { name: "first-contentful-paint", startTime: 120 });
  emit("largest-contentful-paint", { startTime: 200 }, { startTime: 350.26 });
  emit("layout-shift", { value: 0.1, startTime: 100 }, { value: 0.05, startTime: 900 }, { value: 0.5, startTime: 950, hadRecentInput: true }, { value: 0.02, startTime: 5000 });
  emit("event", { interactionId: 1, duration: 80 }, { interactionId: 1, duration: 160 }, { interactionId: 2, duration: 48 }, { interactionId: 0, duration: 900 });
  show("hidden");
  const tx = beacons.flatMap(parse).find((i) => i.type === "transaction")!.body;
  expect(tx).toMatchObject({ transaction: "/orders/:id", contexts: { trace: { op: "pageload" } }, measurements: {
    fcp: { value: 120, unit: "millisecond" }, lcp: { value: 350.3, unit: "millisecond" }, cls: { value: 0.15, unit: "none" }, inp: { value: 160, unit: "millisecond" } } });
});

it("follows navigations, and takes the router's names", async () => {
  const srv = fakeServer();
  init({ dsn: DSN, tracesSampleRate: 1 });
  history.replaceState({}, "", "/login"); // a redirect during the load
  setRoute("/sign-in");
  captureMessage("on the first page");
  history.pushState({}, "", "/login?step=2"); // the same page
  history.pushState({}, "", "/users/99");
  captureMessage("on the second");
  history.pushState({}, "", "/about");
  await flush();
  expect(srv.of("transaction").map((t) => [t.contexts.trace.op, t.transaction])).toEqual([["pageload", "/sign-in"], ["navigation", "/users/:id"]]);
  const events = srv.of("event");
  expect(events.map((e) => e.transaction)).toEqual(["/sign-in", "/users/:id"]);
  expect(events[0].contexts.trace.trace_id).toBe(srv.of("transaction")[0].contexts.trace.trace_id);
});

it("records no vitals for a page opened in the background, and nothing when off", async () => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  const srv = fakeServer();
  init({ dsn: DSN, tracesSampleRate: 1 });
  expect(observers).toHaveLength(0);
  init({ dsn: DSN, tracesSampleRate: 0 });
  history.pushState({}, "", "/x");
  await flush();
  expect(srv.of("transaction").filter((t) => t.transaction === "/x")).toHaveLength(0);
  expect(srv.urls.filter((u) => u.includes("/config"))).toHaveLength(0);
});

it("traces XMLHttpRequest", async () => {
  const srv = fakeServer();
  const headers: string[][] = [];
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
    Object.defineProperty(this, "status", { value: 500 });
    this.dispatchEvent(new Event("loadend"));
  });
  vi.spyOn(XMLHttpRequest.prototype, "setRequestHeader").mockImplementation((n, v) => void headers.push([n, v]));
  init({ dsn: DSN, tracesSampleRate: 1 });
  const x = new XMLHttpRequest();
  x.open("GET", "/api/orders");
  x.send();
  history.pushState({}, "", "/next");
  await flush();
  const [tx] = srv.of("transaction");
  const span = tx.spans.find((s: any) => s.op === "http.client");
  expect(span).toMatchObject({ description: "GET /api/orders", status: "internal_error" });
  expect(headers).toEqual([["traceparent", `00-${tx.contexts.trace.trace_id}-${span.span_id}-01`]]);
  await close(0);
  vi.restoreAllMocks();
});
