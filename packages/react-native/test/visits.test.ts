import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer } from "../../core/test/helpers";
import { close, getVisitorId, init, setAnalyticsConsent, setRoute, track, type Options } from "../src";
import { listeners } from "./react-native";

const KEY = "tracova.visitor";
const MINUTE = 60_000;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const go = (s: string) => listeners.forEach((l) => l(s));
const disk = (data: Record<string, string> = {}) => ({
  data,
  getItem: async (k: string) => data[k] ?? null,
  setItem: async (k: string, v: string) => void (data[k] = v),
  removeItem: async (k: string) => void delete data[k],
});
const start = (o: Partial<Options> = {}) => init({ dsn: DSN, analytics: true, sessions: false, breadcrumbs: false, tracesSampleRate: 0, ...o });
const stop = async () => {
  const closed = close(0);
  await wait(10);
  await closed;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(async () => {
  await stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("counts screens and actions, with the phone they are on", async () => {
  const srv = fakeServer();
  start({ storage: disk() });
  track("app_opened"); // before the storage has answered, and before a screen
  setRoute("Home");
  await wait(3 * MINUTE); // reading, without a touch the SDK could hear
  setRoute("Checkout");
  track("paid");
  go("background");
  await wait(100);
  const views = [...new Map(srv.of("page_view").map((v) => [v.view_id, v])).values()];
  expect(views).toMatchObject([
    { page: "Home", ended: true, active_seconds: 180, actions: [{ name: "app_opened", count: 1 }], os_name: "Android", os_version: "14", device_type: "mobile", device_model: "Pixel 8", screen_width: 800 },
    { page: "Checkout", ended: true, actions: [{ name: "paid", count: 1 }], first_visit: true },
  ]);
  expect(views[0].timezone).toBeTruthy();
  expect(views[0].host).toBeUndefined();
});

it("knows the visitor after a restart, and forgets when asked", async () => {
  const srv = fakeServer();
  const storage = disk();
  start({ storage });
  setRoute("Home");
  await wait(1500);
  const id = getVisitorId();
  await stop();
  await wait(60 * MINUTE);
  start({ storage });
  setRoute("Home");
  await wait(1500);
  expect(getVisitorId()).toBe(id);
  expect(srv.of("page_view").at(-1)).toMatchObject({ visitor_id: id, first_visit: false });
  setAnalyticsConsent(false);
  setRoute("Next");
  await wait(2 * MINUTE);
  expect(storage.data[KEY]).toBeUndefined();
  expect(srv.of("page_view").filter((v) => v.page === "Next")).toEqual([]);
});

it("forgets an id it has not read yet, and what waited from before", async () => {
  const srv = fakeServer();
  const visit = { visitor: "0b7e4a52-6f0e-4c0e-9a59-0d6a4c1f3b11", id: "1b7e4a52-6f0e-4c0e-9a59-0d6a4c1f3b11", made: 1, seen: Date.now(), first: true };
  const storage = disk({ [KEY]: JSON.stringify(visit), "tracova.queue": JSON.stringify([{ category: "visit", type: "page_view", payload: "{}", queued: Date.now() }]) });
  start({ storage, analytics: { waitForConsent: true } });
  setAnalyticsConsent(false);
  setRoute("Home");
  await wait(2 * MINUTE);
  expect(storage.data[KEY]).toBeUndefined();
  expect(srv.of("page_view")).toEqual([]);
  expect(getVisitorId()).toBeUndefined();
});

it("counts every start as a new visitor without a storage", async () => {
  const srv = fakeServer();
  for (let i = 0; i < 2; i++) {
    start();
    setRoute("Home");
    await wait(1500);
    await stop();
  }
  const views = srv.of("page_view").filter((v) => v.sequence === 0);
  expect(views.map((v) => v.first_visit)).toEqual([true, true]);
  expect(views[0].visitor_id).not.toBe(views[1].visitor_id);
});
