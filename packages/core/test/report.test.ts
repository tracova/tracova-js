import { afterEach, expect, it, vi } from "vitest";
import { captureUserReport, setClient, setUser } from "../src";
import { client, fakeServer } from "./helpers";

afterEach(() => {
  setClient(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("sends what a user wrote with what the application knows", async () => {
  const srv = fakeServer();
  const c = client({ environment: "staging" }, { fields: () => ({ transaction: "/orders/:id" }) });
  setClient(c);
  setUser({ id: "42", email: "ada@example.com" });
  const eventId = c.captureException(new Error("card declined"));
  const id = captureUserReport({ message: "  I cannot pay  ", email: "me@example.com" });
  await c.flush();
  const [r] = srv.of("user_report");
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(r).toMatchObject({ report_id: id, kind: "problem", message: "I cannot pay", email: "me@example.com", user_id: "42", environment: "staging", release: "1.0", route: "/orders/:id", event_id: eventId });
  // The address given to setUser is not sent without the person seeing it.
  expect(JSON.stringify(r)).not.toContain("ada@example.com");
});

it("links only a recent error, unless told which", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const srv = fakeServer();
  const c = client();
  c.captureMessage("not an error");
  c.captureUserReport({ message: "a" });
  c.captureException(new Error("old"));
  vi.setSystemTime(Date.now() + 11 * 60_000);
  c.captureUserReport({ message: "b", kind: "question" });
  c.captureUserReport({ message: "c", eventId: "e1" });
  await c.flush();
  expect(srv.of("user_report").map((r) => r.event_id)).toEqual([undefined, undefined, "e1"]);
  expect(srv.of("user_report")[1].kind).toBe("question");
});

it("says when nothing is sent", async () => {
  const srv = fakeServer(() => new Response("{}", { headers: { "X-Tracova-Rate-Limits": "60:user_report:rate_limit" } }));
  expect(captureUserReport({ message: "no client" })).toBe("");
  const c = client();
  expect(c.captureUserReport({ message: "   " })).toBe("");
  expect(c.captureUserReport({ message: "x".repeat(5000) })).not.toBe("");
  await c.flush();
  expect(c.captureUserReport({ message: "too many" })).toBe("");
  expect(c.captureMessage("errors still go")).not.toBe("");
  expect(srv.fetch).toHaveBeenCalled();
});

it("makes room for a report before traces, never by dropping an error", () => {
  fakeServer(() => new Response("", { status: 503 }));
  const c = client();
  for (let i = 0; i < 99; i++) c.transport!.add("trace", "transaction", "{}");
  c.transport!.add("error", "event", "{}");
  expect(c.captureUserReport({ message: "x" })).not.toBe("");
  const d = client();
  for (let i = 0; i < 100; i++) d.transport!.add("error", "event", "{}");
  expect(d.captureUserReport({ message: "x" })).toBe("");
  c.transport!.close();
  d.transport!.close();
});
