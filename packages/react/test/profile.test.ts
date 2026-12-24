// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { DSN, fakeServer } from "../../core/test/helpers";
import { close, flush, init } from "../src";

afterEach(async () => {
  await close(0);
  vi.unstubAllGlobals();
});

const trace = { resources: ["https://a.test/main.js"], frames: [{ name: "render", resourceId: 0 }], stacks: [{ frameId: 0 }], samples: [{ timestamp: 5, stackId: 0 }, { timestamp: 15, stackId: 0 }] };

it("sends the page load's profile with its trace", async () => {
  vi.stubGlobal("Profiler", class { stop = async () => trace; });
  const srv = fakeServer();
  history.replaceState({}, "", "/shop");
  init({ dsn: DSN, release: "1.0", tracesSampleRate: 1, profilesSampleRate: 1 });
  history.pushState({}, "", "/next");
  await new Promise((r) => setTimeout(r));
  await flush();
  const p = srv.items.find((i) => i.type === "profile")!;
  const tx = srv.of("transaction")[0];
  expect(p.body).toEqual(trace);
  expect(p.header).toMatchObject({ format: "sampled", transaction: "/shop", trace_id: tx.contexts.trace.trace_id, span_id: tx.contexts.trace.span_id, release: "1.0" });
});

it("does without where the page does not allow it", async () => {
  vi.stubGlobal("Profiler", class { constructor() { throw new Error("disabled by Document Policy"); } });
  const srv = fakeServer();
  init({ dsn: DSN, tracesSampleRate: 1, profilesSampleRate: 1 });
  history.pushState({}, "", "/there");
  await flush();
  expect(srv.of("transaction")).toHaveLength(1);
  expect(srv.items.some((i) => i.type === "profile")).toBe(false);
});
