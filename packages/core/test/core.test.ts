import { afterEach, describe, expect, it, vi } from "vitest";
import { instrument, VERSION } from "../src";
import { parseDsn } from "../src/dsn";
import { createScrubber } from "../src/scrub";
import { parseStack } from "../src/stack";
import { client, fakeServer } from "./helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("dsn", () => {
  it("reads the parts", () => expect(parseDsn("http://k@localhost:8000/p1")).toEqual({ base: "http://localhost:8000/api/v1/ingest/p1", key: "k" }));
  it.each(["", "nope", "https://host/p", "https://k@host", "ftp://k@host/p", "https://k@host/a/b"])("refuses %j", (d) => expect(() => parseDsn(d)).toThrow("invalid DSN"));
});

describe("stack", () => {
  const cases: [string, string, object[]][] = [
    ["V8", "Error: x\n    at a (https://a.test/m.js:1:20)\n    at async Promise.all (index 0)\n    at https://a.test/m.js:3:4", [{ function: "?", lineno: 3, colno: 4 }, { function: "a", filename: "https://a.test/m.js", lineno: 1, colno: 20 }]],
    ["async", "Error\n    at async load (http://l:1/x.js:5:6)", [{ function: "load", filename: "http://l:1/x.js", lineno: 5 }]],
    ["Firefox", "a@https://a.test/m.js:1:20\n@https://a.test/m.js:3:4", [{ function: "?", lineno: 3 }, { function: "a", filename: "https://a.test/m.js", colno: 20 }]],
    ["Hermes", "Error: x\n    at onPress (address at index.android.bundle:1:1234)\n    at apply (native)", [{ function: "apply", filename: "native", in_app: false }, { function: "onPress", filename: "index.android.bundle", lineno: 1, colno: 1234, in_app: true }]],
  ];
  it.each(cases)("reads %s, oldest call first", (_n, stack, want) => expect(parseStack(stack)).toMatchObject(want));
});

describe("scrubber", () => {
  const s = createScrubber(["iban"]);
  it("replaces secrets at any depth", () =>
    expect(s.value({ a: [{ "X-Api-Key": "s", IBAN: "s", ok: 1 }] })).toEqual({ a: [{ "X-Api-Key": "[Filtered]", IBAN: "[Filtered]", ok: 1 }] }));
  it("survives cycles, throwing getters, functions and big input", () => {
    const o: Record<string, unknown> = { f() {}, n: NaN, b: BigInt(1), long: "a".repeat(9000) };
    o.self = o;
    Object.defineProperty(o, "bad", { enumerable: true, configurable: true, get() { throw new Error("no"); } });
    expect(() => JSON.stringify(s.value(o))).not.toThrow();
    delete (o as any).bad;
    expect(() => JSON.stringify(s.value({ self: o }))).not.toThrow();
  });
  it("cleans addresses", () =>
    expect(s.url("https://u:p@a.test/x?page=2&access_token=abc#id_token=z")).toBe("https://a.test/x?page=2&access_token=[Filtered]#id_token=[Filtered]"));
});

describe("client", () => {
  it("sends an error with its cause, scope and release", async () => {
    const srv = fakeServer();
    const c = client();
    c.setUser({ id: "u1" });
    c.setTag("plan", "pro");
    c.setContext("order", { id: 7, password: "s" });
    c.addBreadcrumb({ message: "clicked", data: { token: "s" } });
    const err = new Error("pay", { cause: new TypeError("base") });
    const id = c.captureException(err, { tags: { area: "checkout" } });
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(c.captureException(err)).toBe(""); // the same error again
    expect(await c.flush()).toBe(true);
    expect(srv.of("event")).toMatchObject([{
      event_id: id, level: "error", release: "1.0", environment: "production", user: { id: "u1" }, tags: { plan: "pro", area: "checkout" },
      contexts: { order: { id: 7, password: "[Filtered]" } }, breadcrumbs: [{ message: "clicked", data: { token: "[Filtered]" } }],
      exception: [{ type: "TypeError", value: "base" }, { type: "Error", value: "pay", mechanism: { type: "generic", handled: true } }],
    }]);
    expect(srv.of("event")[0].exception[1].stacktrace.frames.at(-1).filename).toContain("core.test.ts");
    expect(srv.urls[0]).toBe(`https://tracova.test/api/v1/ingest/p1/envelope?key=k1&sdk=test%2F${VERSION}`);
  });

  it("takes thrown values that are not errors, without their contents", async () => {
    const srv = fakeServer();
    const c = client();
    for (const v of ["text", undefined, null, { secret: "s" }]) c.captureException(v);
    await c.flush();
    expect(srv.of("event").map((e) => e.exception[0].value)).toEqual(["text", "undefined", "null", "Object with keys: secret"]);
  });

  it("compresses large envelopes", async () => {
    const srv = fakeServer();
    const c = client();
    c.setContext("big", { items: Array.from({ length: 100 }, () => "x".repeat(400)) });
    c.captureMessage("m");
    await c.flush();
    expect(srv.fetch.mock.calls[0]![1]!.body).toBeInstanceOf(Blob);
    expect(srv.of("event")[0].contexts.big.items).toHaveLength(100);
  });

  it("retries while the server is away", async () => {
    vi.useFakeTimers();
    const srv = fakeServer((n) => (n < 3 ? new Response("", { status: 502 }) : undefined));
    const c = client();
    c.captureMessage("m");
    await vi.advanceTimersByTimeAsync(5000);
    expect(srv.of("event")).toHaveLength(1);
    expect(srv.fetch).toHaveBeenCalledTimes(3);
  });

  it("drops and reports while a quota is spent", async () => {
    const srv = fakeServer((n) => (n === 1 ? new Response("", { status: 429, headers: { "Retry-After": "3600" } }) : undefined));
    const c = client();
    c.captureMessage("a");
    c.captureMessage("b");
    await c.flush();
    expect(srv.of("event")).toHaveLength(0);
    expect(srv.of("client_report")[0].discarded_events).toEqual([{ reason: "ratelimit_backoff", category: "error", quantity: 2 }]);
  });

  it("holds only the category the server names", async () => {
    const srv = fakeServer((n) => (n === 1 ? new Response("", { headers: { "X-Tracova-Rate-Limits": "60:session:rate" } }) : undefined));
    const c = client();
    c.captureMessage("a");
    await c.flush();
    c.startSession();
    c.captureMessage("b");
    await c.flush();
    expect(srv.of("session")).toHaveLength(0);
    expect(srv.of("event")).toHaveLength(1);
  });

  it("does not repeat a refused request", async () => {
    const srv = fakeServer((n) => (n === 1 ? new Response("", { status: 401 }) : undefined));
    const c = client();
    c.captureMessage("a");
    await c.flush();
    expect(srv.of("event")).toHaveLength(0);
    expect(srv.of("client_report")).toHaveLength(1);
  });

  it("gives up on time and stops, with the server away", async () => {
    fakeServer(() => new Response("", { status: 503 }));
    const c = client();
    c.captureMessage("a");
    expect(await c.close(30)).toBe(false);
    await new Promise((r) => setTimeout(r, 20)); // would never return if flush went on
    expect(c.captureMessage("late")).toBe("");
  });

  it("limits a burst and survives a broken beforeSend", async () => {
    const srv = fakeServer();
    const c = client({ beforeSend: (e) => { if (e.message === "bad") throw new Error("bug"); return e.message === "no" ? null : e; } });
    expect(c.captureMessage("bad")).toBe("");
    expect(c.captureMessage("no")).toBe("");
    for (let i = 0; i < 100; i++) c.captureMessage(`m${i}`);
    await c.flush();
    expect(srv.of("event")).toHaveLength(28);
  });

  it("does nothing without a DSN", async () => {
    const srv = fakeServer();
    const c = client({ dsn: "" });
    expect(c.captureException(new Error("x"))).toBe("");
    expect(await c.close()).toBe(true);
    expect(srv.fetch).not.toHaveBeenCalled();
  });

  it("follows a session to its worst state", async () => {
    const srv = fakeServer();
    const c = client();
    const s = c.startSession()!;
    c.captureException(new Error("a"));
    c.captureException(new Error("b"), { mechanism: { type: "onerror", handled: false } });
    s.end();
    await c.flush();
    expect(srv.of("session").map((x) => [x.seq, x.status, x.errors, x.init])).toEqual([[0, "ok", 0, true], [1, "errored", 1, false], [2, "crashed", 2, false], [3, "crashed", 2, false]]);
    expect(srv.of("session")[0]).toMatchObject({ attrs: { release: "1.0", environment: "production" } });
  });

  it("keeps the queue across restarts", async () => {
    let disk: string | null = null;
    const store = { load: async () => disk, save: async (v: string) => void (disk = v) };
    fakeServer(() => new Response("", { status: 503 }));
    const first = client({}, { store });
    first.captureMessage("offline");
    await first.transport!.saved();
    await first.close(10);
    const srv = fakeServer();
    const second = client({}, { store });
    await second.transport!.saved();
    await second.flush();
    await second.transport!.saved();
    expect(srv.of("event").map((e) => e.message)).toEqual(["offline"]);
    expect(disk).toBe("[]");
  });
});

describe("instrument", () => {
  it("records console and network, never itself, and can be undone", async () => {
    const srv = fakeServer();
    const before = { fetch: globalThis.fetch, warn: console.warn };
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = client();
    const undo = instrument(c);
    console.warn("careful", { password: "s" });
    await fetch("https://api.test/x?token=s");
    c.captureMessage("one");
    await c.flush();
    c.captureMessage("two");
    await c.flush();
    expect(srv.of("event")[1].breadcrumbs).toMatchObject([
      { category: "console", level: "warning", message: 'careful {"password":"[Filtered]"}' },
      { category: "fetch", data: { method: "GET", url: "https://api.test/x?token=[Filtered]", status_code: 200 } },
    ]);
    expect(srv.of("event")[1].breadcrumbs).toHaveLength(2);
    expect(spy).toHaveBeenCalledOnce();
    undo();
    expect(globalThis.fetch).toBe(before.fetch);
  });

  it("leaves a failed request failing", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
    const undo = instrument(client());
    await expect(fetch("https://api.test")).rejects.toThrow("offline");
    undo();
  });
});
