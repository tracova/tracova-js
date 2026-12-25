import { afterEach, describe, expect, it, vi } from "vitest";
import { setClient, metrics, utf8, VERSION } from "../src";
import { Histogram } from "../src/histogram";
import { client, fakeServer } from "./helpers";

afterEach(() => {
  setClient(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Points = { asDouble?: number; attributes: unknown[]; timeUnixNano: string; startTimeUnixNano: string; count?: string }[];
const pointsOf = (request: any): Record<string, Points> => {
  const out: Record<string, Points> = {};
  for (const m of request.resourceMetrics[0].scopeMetrics[0].metrics) (out[m.name] ??= []).push(...(m.sum ?? m.gauge ?? m.exponentialHistogram).dataPoints);
  return out;
};

describe("metrics", () => {
  it("adds up and sends OTLP to an address of its own", async () => {
    const srv = fakeServer();
    const c = client({ service: "shop" });
    setClient(c);
    metrics.count("cart", 1, { source: "search", token: "hunter2" });
    metrics.count("cart", 2, { token: "hunter2", source: "search" });
    metrics.count("cart", 1, { source: "home" });
    metrics.count("cart", -1);
    metrics.gauge("open", 4);
    metrics.gauge("open", 2, { unit: "{tab}" });
    metrics.gauge("open", 3);
    metrics.distribution("wait", 120, { unit: "ms", attributes: { ok: true } });
    metrics.distribution("wait", NaN);
    await c.flush();
    expect(srv.urls).toEqual([`https://tracova.test/api/v1/ingest/otlp/v1/metrics?key=k1&sdk=test%2F${VERSION}`]);
    const [sent] = srv.of("metrics");
    const p = pointsOf(sent);
    expect(p.cart!.map((x) => x.asDouble)).toEqual([3, 1]);
    expect(p.open!.map((x) => x.asDouble)).toEqual([3, 2]); // another unit is another series
    expect(p.wait![0]).toMatchObject({ count: "1", sum: 120, attributes: [{ key: "ok", value: { boolValue: true } }] });
    expect(BigInt(p.cart![0]!.timeUnixNano) >= BigInt(p.cart![0]!.startTimeUnixNano)).toBe(true);
    expect(JSON.stringify(sent)).not.toContain("hunter2");
    expect(JSON.stringify(sent.resourceMetrics[0].resource)).toContain("shop");
    await c.flush();
    expect(srv.of("metrics")).toHaveLength(1);
  });

  it("bounds the series, and stops when the quota is spent", async () => {
    let refuse = false;
    const srv = fakeServer(() => (refuse ? new Response("", { status: 429, headers: { "Retry-After": "9999" } }) : undefined));
    const c = client();
    for (let i = 0; i < 510; i++) c.metrics.add("count", "bad", 1, { attributes: { user: i } });
    await c.flush();
    expect(pointsOf(srv.of("metrics")[0]).bad).toBeDefined();
    expect(srv.of("metrics")[0].resourceMetrics[0].scopeMetrics[0].metrics).toHaveLength(500);
    expect(srv.of("client_report")[0].discarded_events).toEqual([{ reason: "too_many_series", category: "metric", quantity: 10 }]);
    refuse = true;
    c.metrics.add("count", "a", 1);
    c.metrics.send();
    await vi.waitFor(() => expect(c.transport!.isHeld("metric")).toBe(true));
    refuse = false;
    c.metrics.add("count", "a", 1);
    c.captureMessage("still arrives");
    await c.flush();
    expect(srv.of("metrics")).toHaveLength(1);
    expect(srv.of("event")).toHaveLength(1);
  });

  it("puts every value into its bucket", () => {
    const values = [0, 1, 2, 2.1, 1000, 1e-9, 1e9, -4];
    const h = new Histogram();
    values.forEach((v) => h.add(v));
    const o = h.otlp() as any;
    expect(o).toMatchObject({ count: "8", zeroCount: "1", min: -4, max: 1e9 });
    expect(o.positive.bucketCounts.length).toBeLessThanOrEqual(160);
    const base = 2 ** (2 ** -o.scale);
    o.positive.bucketCounts.forEach((n: string, i: number) => {
      const [lo, hi] = [base ** (o.positive.offset + i) * (1 + 1e-12), base ** (o.positive.offset + i + 1) * (1 + 1e-12)];
      expect(values.filter((v) => v > lo && v <= hi)).toHaveLength(Number(n));
    });
  });
});

describe("attachments and snapshots", () => {
  it("sends files exactly, and the state with errors only", async () => {
    const srv = fakeServer();
    const state = { cart: 2, password: "hunter2" };
    const c = client({ snapshot: () => state });
    const bytes = new Uint8Array([0, 10, 255, 13, 10]);
    c.captureException(new Error("x"), { attachments: [{ filename: "é.txt", data: "ünï\ncode" }, { filename: "shot.png", contentType: "image/png", type: "screenshot", data: bytes }, { filename: "big", data: new Uint8Array(700 << 10) }] });
    c.captureMessage("no state");
    await c.flush();
    expect(srv.of("snapshot")).toEqual([{ cart: 2, password: "[Filtered]" }]);
    const files = srv.items.filter((i) => i.type === "attachment");
    expect(files.map((f) => [f.header.filename, f.header.content_type, f.header.attachment_type])).toEqual([["é.txt", "text/plain", "attachment"], ["shot.png", "image/png", "screenshot"]]);
    expect(files[0]!.raw).toEqual(utf8("ünï\ncode"));
    expect(files[1]!.raw).toEqual(bytes);
    expect(srv.of("event")).toHaveLength(2);
  });

  it("does not lose the event to a broken snapshot", async () => {
    const srv = fakeServer();
    const c = client({ snapshot: () => { throw new Error("store gone"); } });
    expect(c.captureException(new Error("x"))).not.toBe("");
    await c.flush();
    expect(srv.of("event")).toHaveLength(1);
    expect(srv.of("snapshot")).toHaveLength(0);
  });

  it("keeps the event but not its files on the device", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    let stored = "";
    const c = client({}, { store: { load: async () => null, save: async (v) => void (stored = v) } });
    c.captureException(new Error("x"), { attachments: [{ filename: "a", data: "secret file" }] });
    await c.transport!.saved();
    await vi.waitFor(() => expect(JSON.parse(stored)).toHaveLength(1));
    expect(stored).not.toContain("secret file");
    c.transport!.close();
  });

  it("encodes text without TextEncoder too", () => {
    const texts = ["plain", "é€😀", "half \ud83d pair", "\udc00x"];
    const want = texts.map((t) => utf8(t));
    vi.stubGlobal("TextEncoder", undefined);
    expect(texts.map((t) => utf8(t))).toEqual(want);
  });
});
