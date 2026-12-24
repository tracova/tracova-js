// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer, parse } from "../../core/test/helpers";
import { close, ErrorBoundary, flush, init } from "../src";

let root: Root;
let div: HTMLElement;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  div = document.createElement("div");
  root = createRoot(div);
});
afterEach(async () => {
  act(() => root.unmount());
  await close(0);
  vi.unstubAllGlobals();
});

it("reports a render error once, shows the fallback and recovers", async () => {
  const srv = fakeServer();
  vi.spyOn(console, "error").mockImplementation(() => {});
  init({ dsn: DSN, release: "1.0" });
  let broken = true;
  const Child = () => {
    if (broken) throw new Error("render failed");
    return <p>fine</p>;
  };
  act(() => root.render(
    <ErrorBoundary context={{ tags: { area: "cart" } }} fallback={({ eventId, reset }) => <button onClick={reset}>{eventId}</button>}><Child /></ErrorBoundary>,
  ));
  await flush();
  const events = srv.of("event");
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ tags: { area: "cart" }, transaction: "/", exception: [{ value: "render failed", mechanism: { type: "react.error_boundary", handled: true } }] });
  expect(events[0].contexts.react.component_stack).toContain("Child");
  expect(div.querySelector("button")!.textContent).toBe(events[0].event_id);
  broken = false;
  document.body.append(div);
  act(() => div.querySelector("button")!.click());
  expect(div.textContent).toBe("fine");
});

it("catches uncaught errors and rejections, with navigation steps", async () => {
  const srv = fakeServer();
  init({ dsn: DSN });
  history.pushState({}, "", "/orders?token=s");
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("uncaught"), message: "uncaught" }));
  window.dispatchEvent(new ErrorEvent("error", { message: "Script error." }));
  window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("rejected") }));
  await flush();
  const events = srv.of("event");
  expect(events.map((e) => [e.exception[0].value, e.exception[0].mechanism.handled])).toEqual([["uncaught", false], ["rejected", false]]);
  expect(events[0]).toMatchObject({ transaction: "/orders", breadcrumbs: [{ category: "navigation", message: "/orders?token=[Filtered]" }] });
  expect(JSON.stringify(events)).not.toContain("token=s");
  expect(srv.of("session")).toHaveLength(0); // no release
});

it("hands the queue to a beacon when the page goes", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const beacons: string[] = [];
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (_u: string, b: string) => beacons.push(b) > 0 });
  init({ dsn: DSN, release: "1.0" });
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("last"), message: "last" }));
  window.dispatchEvent(new Event("pagehide"));
  const items = beacons.flatMap(parse);
  expect(items.filter((i) => i.type === "session").map((i) => i.body.status)).toEqual(["ok", "crashed", "crashed"]);
  expect(items.filter((i) => i.type === "event")).toHaveLength(1);
});

it("never throws for wrong options, and gives everything back", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => init({ dsn: "nope" })).not.toThrow();
  expect(error).toHaveBeenCalled();
  error.mockRestore();
  const before = [console.log, history.pushState, XMLHttpRequest.prototype.open];
  init({ dsn: DSN });
  expect(console.log).not.toBe(before[0]);
  await close(0);
  expect([console.log, history.pushState, XMLHttpRequest.prototype.open]).toEqual(before);
});
