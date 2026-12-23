import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer } from "../../core/test/helpers";
import { captureException, close, flush, init, logger, setRoute } from "../src";
import { listeners } from "./react-native";

const g = globalThis as any;
let ended: unknown[][];
let handler: (e: unknown, fatal?: boolean) => void;
let onUnhandled: (id: number, reason: unknown) => void;
beforeEach(() => {
  ended = [];
  const crash = (...a: unknown[]) => void ended.push(a);
  handler = crash;
  g.ErrorUtils = { getGlobalHandler: () => handler, setGlobalHandler: (h: typeof handler) => (handler = h) };
  g.HermesInternal = { hasPromise: () => true, enablePromiseRejectionTracker: (o: any) => (onUnhandled = o.onUnhandled) };
});
afterEach(async () => {
  await close(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete g.ErrorUtils;
  delete g.HermesInternal;
});

const release = (name: string) => Object.assign(new Error(name), { stack: `Error: ${name}\n    at onPress (address at /data/app/x/index.android.bundle:1:99)` });
const disk = () => {
  const data: Record<string, string> = {};
  return { data, getItem: async (k: string) => data[k] ?? null, setItem: async (k: string, v: string) => void (data[k] = v) };
};

it("sends a fatal error before the app ends", async () => {
  const srv = fakeServer();
  init({ dsn: DSN, release: "1.0", app: { version: "1.0", build: "7" } });
  handler(release("fatal"), true);
  expect(ended).toHaveLength(0);
  await vi.waitFor(() => expect(ended).toHaveLength(1));
  expect(srv.of("event")).toMatchObject([{
    level: "fatal", platform: "react-native",
    contexts: { os: { name: "Android", version: "14" }, device: { model: "Pixel 8", device_type: "mobile", screen_width_pixels: 800 }, app: { app_version: "1.0", app_build: "7" }, runtime: { name: "hermes" } },
    exception: [{ mechanism: { handled: false }, stacktrace: { frames: [{ filename: "app:///index.android.bundle", lineno: 1, colno: 99 }] } }],
  }]);
  expect(srv.of("session").at(-1)).toMatchObject({ status: "crashed" });
});

it("sends an error raised offline after a restart", async () => {
  const storage = disk();
  vi.stubGlobal("fetch", async () => { throw new TypeError("Network request failed"); });
  init({ dsn: DSN, storage });
  handler(release("offline"), true);
  await vi.waitFor(() => expect(ended).toHaveLength(1), 3000);
  await close(0);
  const srv = fakeServer();
  init({ dsn: DSN, storage });
  await vi.waitFor(() => expect(srv.of("event")).toHaveLength(1));
  await vi.waitFor(() => expect(storage.data["tracova.queue"]).toBe("[]"));
});

it("reports unhandled rejections", async () => {
  const srv = fakeServer();
  init({ dsn: DSN });
  onUnhandled(1, new Error("rejected"));
  await flush();
  expect(srv.of("event")[0].exception[0].mechanism).toEqual({ type: "onunhandledrejection", handled: false });
});

it("starts a new session after a long time in the background only", async () => {
  vi.useFakeTimers();
  const srv = fakeServer();
  init({ dsn: DSN, release: "1.0" });
  const go = (s: string) => listeners.forEach((l) => l(s));
  go("background");
  vi.advanceTimersByTime(5000);
  go("active");
  go("background");
  vi.advanceTimersByTime(60_000);
  go("active");
  await vi.advanceTimersByTimeAsync(1000);
  const sids = srv.of("session").map((s) => s.sid);
  expect(new Set(sids).size).toBe(2);
  expect(srv.of("session").map((s) => s.status)).toEqual(["ok", "exited", "exited", "ok"]);
});

it("times screens, names errors after them, and sends all when the app is left", async () => {
  const srv = fakeServer();
  init({ dsn: DSN, tracesSampleRate: 1 });
  setRoute("Home");
  setRoute("Home");
  setRoute("Order");
  captureException(new Error("x"));
  logger.info("order opened");
  listeners.forEach((l) => l("background"));
  await vi.waitFor(() => expect(srv.of("log")).toHaveLength(1));
  expect(srv.of("transaction").map((t) => [t.transaction, t.contexts.trace.op, t.platform])).toEqual([["Home", "navigation", "react-native"], ["Order", "navigation", "react-native"]]);
  expect(srv.of("event")[0]).toMatchObject({ transaction: "Order", contexts: { trace: { trace_id: srv.of("transaction")[1].contexts.trace.trace_id } } });
});
