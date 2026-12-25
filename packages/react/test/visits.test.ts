// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer, parse } from "../../core/test/helpers";
import { close, getVisitorId, init, setAnalyticsConsent, setRoute, track, type Options } from "../src";

const KEY = "tracova.visitor";
const MINUTE = 60_000;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const sign = () => window.dispatchEvent(new Event("pointermove"));
const el = (s: string) => document.querySelector<HTMLElement>(s)!;
const show = (state: string) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};
const start = (o: Partial<Options> = {}) => init({ dsn: DSN, analytics: true, sessions: false, breadcrumbs: false, tracesSampleRate: 0, release: "shop@1", ...o });
/** The latest message of each view. */
const latest = (views: any[]) => [...new Map(views.map((v) => [v.view_id, v])).values()];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-25T10:00:00Z") });
  history.replaceState({}, "", "/orders/1234?email=ada@example.com&utm_source=news&utm_campaign=may#top");
  Object.defineProperty(document, "referrer", { configurable: true, get: () => "https://ada:pw@www.google.com/search?q=private" });
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: undefined });
});
afterEach(async () => {
  const closed = close(0);
  await wait(10);
  await closed;
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(document, "referrer");
  Reflect.deleteProperty(navigator, "webdriver");
  Reflect.deleteProperty(navigator, "userAgent");
  vi.unstubAllGlobals(); // one test takes localStorage away
  localStorage.clear();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

it("does nothing unless it is switched on", async () => {
  const srv = fakeServer();
  start({ analytics: false });
  track("signup");
  sign();
  await wait(5 * MINUTE);
  expect(srv.fetch).not.toHaveBeenCalled();
  expect(localStorage).toHaveLength(0);
  expect(getVisitorId()).toBeUndefined();
});

it("sends the page with where the visitor came from, and nothing else of the address", async () => {
  const srv = fakeServer();
  start();
  setRoute("/orders/:orderId");
  await wait(1500);
  const [v] = srv.of("page_view");
  expect(v).toMatchObject({
    page: "/orders/:id", route: "/orders/:orderId", host: location.host, referrer: "www.google.com/search", campaign: { source: "news", name: "may" },
    sequence: 0, first_visit: true, ended: false, visitor_id: getVisitorId(), release: "shop@1", environment: "production", clicks: [], actions: [],
    started_at: "2026-12-25T10:00:00.000Z",
  });
  expect(JSON.stringify(srv.items)).not.toMatch(/ada|private|email|top/);
});

it("waits for consent: nothing kept, nothing sent; and forgets when it is taken back", async () => {
  const srv = fakeServer();
  start({ analytics: { waitForConsent: true } });
  el("body").innerHTML = "<button id=pay>Pay</button>";
  el("#pay").click();
  track("signup");
  await wait(5 * MINUTE);
  expect(srv.fetch).not.toHaveBeenCalled();
  expect(localStorage).toHaveLength(0);

  setAnalyticsConsent(true);
  await wait(1500);
  expect(srv.of("page_view")).toMatchObject([{ referrer: "www.google.com/search", clicks: [], actions: [] }]); // not what was before
  const id = getVisitorId();
  expect(localStorage.getItem(KEY)).toContain(id);

  setAnalyticsConsent(false);
  history.pushState({}, "", "/next");
  sign();
  track("signup");
  show("hidden");
  await wait(5 * MINUTE);
  expect(srv.of("page_view")).toHaveLength(1);
  expect(localStorage).toHaveLength(0);
  expect(getVisitorId()).toBeUndefined();

  show("visible");
  setAnalyticsConsent(true);
  await wait(1500);
  expect(srv.of("page_view")[1].visitor_id).not.toBe(id);
});

it("drops what waits when consent is taken back, also in another tab", async () => {
  vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
  start();
  await wait(1500);
  localStorage.removeItem(KEY);
  window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: null }));
  const beacons: string[] = [];
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (_: string, b: string) => beacons.push(b) > 0 });
  await wait(MINUTE);
  show("hidden");
  expect(beacons.flatMap(parse).filter((i) => i.type === "page_view")).toEqual([]);
  expect(localStorage).toHaveLength(0);
});

it("names what was clicked, never its text or value", async () => {
  const srv = fakeServer();
  document.body.innerHTML = `
    <button id="pay"><i>Pay Ada</i></button>
    <button id="x1" data-tracova-name="Subscribe">Ada</button>
    <div data-tracova-block><button id="hidden">Ada</button></div>
    <p>Only Ada</p>
    <label>Agree Ada<input id="agree" type="checkbox"></label>
    <input name="city" value="Ada">
    <a id="in" href="/cart?user=ada">Ada</a>
    <a id="out" href="https://partner.example/offer?user=ada">Ada</a>
    <a id="file" href="/files/prices.pdf?sig=ada">Ada</a>
    <a id="mail" href="mailto:ada@example.com">Ada</a>`;
  document.querySelectorAll("a").forEach((a) => a.addEventListener("click", (e) => e.preventDefault()));
  el("#pay").addEventListener("click", (e) => e.stopPropagation());
  start();
  for (const s of ["#pay i", "#pay", "#x1", "#hidden", "p", "label", "[name=city]", "#in", "#out", "#file", "#mail"]) el(s).click();
  await wait(1500);
  const [v] = srv.of("page_view");
  expect(v.clicks).toEqual([
    { name: "button#pay", kind: "control", count: 2 },
    { name: "Subscribe", named: true, kind: "control", count: 1 },
    { name: "input#agree", kind: "control", count: 1 },
    { name: 'input[name="city"]', kind: "control", count: 1 },
    { name: "a#in", kind: "link", count: 1 },
    { name: "a#out", kind: "outbound", target: "partner.example/offer", count: 1 },
    { name: "a#file", kind: "download", target: `${location.host}/files/prices.pdf`, count: 1 },
    { name: "a#mail", kind: "link", count: 1 },
  ]);
  expect(JSON.stringify(v)).not.toMatch(/ada/i);
});

it("sends no more than 50 different clicks and actions", async () => {
  const srv = fakeServer();
  document.body.innerHTML = Array.from({ length: 60 }, (_, i) => `<button id="b${i}"></button>`).join("");
  start();
  document.querySelectorAll("button").forEach((b) => b.click());
  for (let i = 0; i < 60; i++) track(`a${i}`);
  track("a1");
  await wait(1500);
  const [v] = srv.of("page_view");
  expect([v.clicks.length, v.actions.length, v.actions[1].count]).toEqual([50, 50, 2]);
});

it("updates the view once a minute while it is used, and counts only that time", async () => {
  const srv = fakeServer();
  start();
  await wait(1500);
  sign();
  await wait(MINUTE);
  track("signup");
  await wait(9 * MINUTE); // nobody moves
  const views = srv.of("page_view");
  expect(new Set(views.map((v) => v.view_id)).size).toBe(1);
  expect(views.map((v) => v.sequence)).toEqual(views.map((_, i) => i));
  expect(views).toHaveLength(11);
  expect(views.at(-1)).toMatchObject({ actions: [{ name: "signup", count: 1 }], active_seconds: 61.5, ended: false });

  await wait(25 * MINUTE);
  const idle = srv.of("page_view");
  expect(idle.at(-1).ended).toBe(true); // after 30 minutes without a sign
  await wait(60 * MINUTE);
  expect(srv.of("page_view")).toHaveLength(idle.length);

  sign(); // back at last: another visit, which came from nowhere
  await wait(1500);
  const next = srv.of("page_view").at(-1);
  expect(next).toMatchObject({ sequence: 0, first_visit: false, visitor_id: views[0].visitor_id, page: "/orders/:id" });
  expect(next.visit_id).not.toBe(views[0].visit_id);
  expect(next.referrer).toBeUndefined();
  expect(next.campaign).toBeUndefined();
});

it("ends a view when the page is hidden, and goes on when it is back soon", async () => {
  const srv = fakeServer();
  start();
  await wait(3000);
  show("hidden");
  window.dispatchEvent(new Event("pagehide"));
  await wait(10 * MINUTE);
  expect(srv.of("page_view").map((v) => [v.sequence, v.ended, v.active_seconds])).toEqual([[0, false, 1], [1, true, 3]]);
  show("visible");
  await wait(6000);
  show("hidden");
  await wait(40 * MINUTE);
  show("visible");
  await wait(1500);
  const views = srv.of("page_view");
  expect(views.slice(2).map((v) => [v.sequence, v.ended])).toEqual([[2, false], [3, true], [0, false]]);
  expect(new Set(views.map((v) => v.visit_id)).size).toBe(2);
});

it("follows navigations in one visit, across midnight, and takes a redirect for one page", async () => {
  vi.setSystemTime(new Date("2026-12-25T23:59:00Z"));
  const srv = fakeServer();
  start();
  history.replaceState({}, "", "/login"); // a redirect while the page opens
  await wait(MINUTE);
  sign();
  history.pushState({}, "", "/login?step=2"); // the same page
  history.pushState({}, "", "/users/99");
  await wait(2 * MINUTE);
  history.pushState({}, "", "/about");
  await wait(1500);
  const views = latest(srv.of("page_view"));
  expect(views.map((v) => [v.page, v.ended])).toEqual([["/login", true], ["/users/:id", true], ["/about", false]]);
  expect(new Set(views.map((v) => v.visit_id)).size).toBe(1);
  // Every view says where the visit began.
  expect(views.map((v) => [v.referrer, v.campaign.source])).toEqual(Array(3).fill(["www.google.com/search", "news"]));
});

it("shares visitor and visit between tabs, and knows who returns", async () => {
  const srv = fakeServer();
  start();
  await wait(1500);
  const other = JSON.parse(localStorage.getItem(KEY)!);
  localStorage.setItem(KEY, JSON.stringify({ ...other, seen: Date.now() + 29 * MINUTE })); // used in another tab later
  show("hidden");
  await wait(50 * MINUTE);
  show("visible");
  await wait(6000);
  expect(new Set(srv.of("page_view").map((v) => v.visit_id)).size).toBe(1);

  const closed = close(0);
  await wait(10);
  await closed;
  await wait(24 * 60 * MINUTE);
  start();
  await wait(1500);
  const back = srv.of("page_view").at(-1);
  expect(back).toMatchObject({ visitor_id: other.visitor, first_visit: false, referrer: "www.google.com/search" });
  expect(back.visit_id).not.toBe(other.id);
});

it("gives a new id after 13 months, and does without a storage that is broken or blocked", async () => {
  const srv = fakeServer();
  start();
  const id = getVisitorId();
  const closed = close(0);
  await wait(10);
  await closed;
  const v = JSON.parse(localStorage.getItem(KEY)!);
  localStorage.setItem(KEY, JSON.stringify({ ...v, made: Date.now() - 400 * 24 * 60 * MINUTE, seen: Date.now() - 40 * MINUTE }));
  start();
  expect(getVisitorId()).not.toBe(id);
  localStorage.setItem(KEY, "{broken");
  start();
  expect(getVisitorId()).toMatch(/^[0-9a-f-]{36}$/);
  vi.stubGlobal("localStorage", { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } });
  start();
  const kept = getVisitorId();
  history.pushState({}, "", "/b");
  await wait(1500);
  expect(srv.of("page_view").at(-1)).toMatchObject({ page: "/b", visitor_id: kept });
});

it("sends the last of a view with the page", async () => {
  fakeServer();
  const beacons: string[] = [];
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (_: string, b: string) => beacons.push(b) > 0 });
  start();
  track("signup");
  window.dispatchEvent(new Event("pagehide")); // within the first second
  expect(beacons.flatMap(parse).filter((i) => i.type === "page_view").map((i) => i.body)).toMatchObject([{ sequence: 0, ended: true, actions: [{ name: "signup" }] }]);
});

it("keeps only the newest update of a view while offline", async () => {
  let online = false;
  const srv = fakeServer(() => (online ? undefined : new Response("", { status: 503 })));
  start();
  for (let i = 0; i < 20; i++) {
    await wait(MINUTE);
    sign();
  }
  online = true;
  await wait(MINUTE);
  const sequences = srv.of("page_view").map((v) => v.sequence);
  expect(sequences[0]).toBe(0); // the one that is charged
  expect(sequences.length).toBeLessThanOrEqual(4);
  expect(sequences.at(-1)).toBeGreaterThanOrEqual(19);
});

it("reports a bot instead of a visit, and keeps nothing about it", async () => {
  const srv = fakeServer();
  Object.defineProperty(navigator, "webdriver", { configurable: true, value: true });
  start({ analytics: { waitForConsent: true } });
  sign();
  track("signup");
  await wait(2 * MINUTE);
  expect(srv.of("bot_request")).toMatchObject([{ seen_by: "browser", automated: true, page: "/orders/:id", host: location.host, user_agent: navigator.userAgent }]);
  Object.defineProperty(navigator, "webdriver", { configurable: true, value: false });
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" });
  start();
  await wait(2000);
  expect(srv.of("bot_request")[1].automated).toBe(false);
  expect(srv.of("page_view")).toEqual([]);
  expect(localStorage).toHaveLength(0);
  expect(getVisitorId()).toBeUndefined();
});
