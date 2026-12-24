// @vitest-environment jsdom
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer, parse, type Item } from "../../core/test/helpers";
import { addBreadcrumb, captureException, captureMessage, captureUserReport, close, flush, init, setUser, type Options } from "../src";

const settings = (over: object = {}) => ({
  replay: { session_sample_rate: 0, error_sample_rate: 1, max_duration_s: 3600, recording_mode: "normal", mask_all_text: true, mask_all_inputs: true,
    mask_rules: [], trigger_conditions: { levels: ["error", "fatal"] }, ...over },
});

interface Segment { header: any; about: any; events: any[]; text: string }

function segments(items: Item[]): Segment[] {
  return items.flatMap((i, at) => {
    if (i.type !== "replay_recording") return [];
    const text = Buffer.from(i.raw[0] === 0x1f ? gunzipSync(i.raw) : i.raw).toString();
    return [{ header: i.header, about: items[at - 1]!.body, events: JSON.parse(text), text }];
  });
}

const page = `
  <h1 title="Hello Ada">Ada Lovelace</h1>
  <input id="city" value="London" placeholder="Where Ada lives">
  <input id="secret" type="password" value="hunter2">
  <input name="card-number" value="4111111111111111">
  <div data-tracova-block><b>blocked words</b></div>
  <p class="vip">Countess</p>
  <a href="/orders?token=abc123&page=2">orders</a><a href="mailto:ada@example.com">mail</a>`;

let beacons: (string | Blob)[];
/** Starts and waits until the recorder is loaded and has its first picture. */
async function begin(o: Partial<Options> = {}) {
  const seen = vi.spyOn(sessionStorage.__proto__, "removeItem");
  init({ dsn: DSN, release: "1.0", tracesSampleRate: 0, sessions: false, breadcrumbs: true, replay: true, ...o });
  await vi.waitFor(() => expect(seen).toHaveBeenCalled());
  await import("@rrweb/record");
  await new Promise((r) => setTimeout(r, 30));
}
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  beacons = [];
  document.body.innerHTML = page;
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (_: string, b: string | Blob) => beacons.push(b) > 0 });
  history.replaceState({}, "", "/account?token=abc123");
});
afterEach(async () => {
  await close(0);
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the time before an error, links both, and masks everything readable", async () => {
  const srv = fakeServer(undefined, settings());
  await begin();
  setUser({ id: "42" });
  document.querySelector("h1")!.textContent = "Countess Ada";
  document.querySelector("h1")!.setAttribute("title", "Bye Ada");
  addBreadcrumb({ type: "http", category: "fetch", data: { method: "GET", url: "/api?token=abc123", status_code: 500, duration_ms: 20 } });
  addBreadcrumb({ category: "cart", message: "item added" });
  document.querySelector<HTMLElement>("#city")!.click();
  captureMessage("not worth a replay");
  await flush();
  expect(segments(srv.items)).toHaveLength(0);
  const id = captureException(new Error("boom"));
  await settle(600);
  await flush();
  const [s, ...more] = segments(srv.items);
  expect(more).toHaveLength(0);
  expect(s!.header).toMatchObject({ segment_id: 0, mode: "buffer", masked: true });
  expect(s!.header.ended_at).toBeGreaterThanOrEqual(s!.header.started_at);
  expect(s!.about).toMatchObject({ replay_id: s!.header.replay_id, user: { id: "42" }, error_ids: [id], release: "1.0", urls: [expect.stringContaining("/account?token=[Filtered]")] });
  const events = srv.of("event");
  expect(events[0].contexts.replay).toBeUndefined();
  expect(events[1].contexts.replay).toEqual({ replay_id: s!.header.replay_id });
  expect(s!.events.map((e) => e.type)).toEqual(expect.arrayContaining([2, 3, 4, 5]));
  for (const word of ["Ada", "Countess", "London", "hunter2", "4111", "blocked", "abc123", "ada@example"]) expect(s!.text).not.toContain(word);
  expect(s!.text).toContain("page=2");
  const custom = s!.events.filter((e) => e.type === 5).map((e) => [e.data.tag, e.data.payload]);
  expect(custom).toContainEqual(["performanceSpan", expect.objectContaining({ op: "resource.fetch", data: { method: "GET", statusCode: 500 } })]);
  expect(custom).toContainEqual(["breadcrumb", expect.objectContaining({ category: "cart", message: "item added" })]);
  expect(custom).toContainEqual(["breadcrumb", expect.objectContaining({ category: "ui.click", message: "input#city" })]);
});

it("always hides secret fields, and what a rule names, when masking is off", async () => {
  const srv = fakeServer(undefined, settings({ mask_all_text: false, mask_all_inputs: false, mask_rules: [{ action: "mask", selector: ".vip" }, { action: "block", selector: "h1" }] }));
  await begin();
  captureException(new Error("boom"));
  await settle(600);
  await flush();
  const [s] = segments(srv.items);
  expect(s!.header.masked).toBe(false);
  for (const word of ["London", "Where Ada lives"]) expect(s!.text).toContain(word);
  for (const word of ["hunter2", "4111", "Countess", "Ada Lovelace", "blocked", "abc123"]) expect(s!.text).not.toContain(word);
});

it("masks everything when a rule cannot be read", async () => {
  const srv = fakeServer(undefined, settings({ mask_all_text: false, mask_all_inputs: false, mask_rules: [{ action: "mask", selector: "p[[" }] }));
  await begin();
  captureException(new Error("boom"));
  await settle(600);
  await flush();
  const [s] = segments(srv.items);
  expect(s!.header.masked).toBe(true);
  expect(s!.text).not.toContain("London");
});

it("records whole visits, and goes on after a page load", async () => {
  const srv = fakeServer(undefined, settings({ session_sample_rate: 1 }));
  await begin();
  captureMessage("linked too");
  window.dispatchEvent(new Event("pagehide"));
  await flush();
  const sent = async () => segments([...srv.items, ...(await Promise.all(beacons.map(async (b) => parse(typeof b === "string" ? b : await b.arrayBuffer())))).flat()]);
  const [first] = await sent();
  expect(first!.header).toMatchObject({ segment_id: 0, mode: "session" });
  const kept = sessionStorage.getItem("tracova.replay")!;
  expect(JSON.parse(kept)).toMatchObject({ id: first!.header.replay_id, segment: 1 });
  await close(0);
  sessionStorage.setItem("tracova.replay", kept);
  await begin();
  expect(sessionStorage.getItem("tracova.replay")).toBeNull(); // a duplicated tab starts its own
  window.dispatchEvent(new Event("pagehide"));
  await flush();
  const second = (await sent()).at(-1)!;
  expect(second.header).toMatchObject({ replay_id: first!.header.replay_id, segment_id: 1 });
  expect(second.events.some((e) => e.type === 2)).toBe(true);
});

it("records nothing unless asked for by the page and the project", async () => {
  for (const [o, s] of [[{ replay: false }, {}], [{}, { recording_mode: "disabled" }], [{}, { error_sample_rate: 0 }]] as const) {
    const srv = fakeServer(undefined, settings(s));
    init({ dsn: DSN, tracesSampleRate: 0, replay: true, ...o });
    await settle(50);
    captureException(new Error("boom"));
    await settle(550);
    await flush();
    expect(srv.of("event")[0].contexts.replay).toBeUndefined();
    expect(segments(srv.items)).toHaveLength(0);
    await close(0);
  }
});

it("does not send a replay for an error that beforeSend drops", async () => {
  const srv = fakeServer(undefined, settings());
  await begin({ beforeSend: () => null });
  captureException(new Error("boom"));
  await settle(600);
  await flush();
  expect(segments(srv.items)).toHaveLength(0);
});

it("keeps the buffered replay when a user reports something", async () => {
  // Not one level is kept, but a person wrote.
  const srv = fakeServer(undefined, settings({ trigger_conditions: { levels: [] } }));
  await begin();
  captureException(new Error("not kept"));
  await settle(700);
  expect(segments(srv.items)).toHaveLength(0);
  expect(captureUserReport({ message: "I cannot pay" })).not.toBe("");
  await settle(700);
  await flush();
  const [r] = srv.of("user_report");
  const [s] = segments(srv.items);
  expect(s!.header).toMatchObject({ replay_id: r.replay_id, mode: "buffer", segment_id: 0 });
});
