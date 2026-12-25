import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer } from "../../core/test/helpers";

const GPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const request = (url: string, ua: string, method = "GET") => new Request(url, { method, headers: { "user-agent": ua } });

let server: typeof import("../src/server");
beforeEach(async () => {
  vi.resetModules(); // it remembers what it was told to wait for
  server = await import("../src/server");
});
afterEach(() => vi.unstubAllGlobals());

it("reports a crawler's request and never a person's", async () => {
  const srv = fakeServer();
  const kept: Promise<unknown>[] = [];
  const o = { dsn: DSN, status: 404, release: "1", waitUntil: (p: Promise<unknown>) => void kept.push(p) };
  expect(server.reportBot(request("https://shop.example/orders/1234?token=s", GPT), o)).toBe(true);
  expect(server.reportBot(request("https://shop.example/app.js", GPT), o)).toBe(true); // a file of a page
  expect(server.reportBot(request("https://shop.example/", CHROME), o)).toBe(false);
  await Promise.all(kept);
  expect(srv.of("bot_request")).toEqual([{
    request_id: expect.stringMatching(/^[0-9a-f-]{36}$/), timestamp: expect.any(String), seen_by: "server", user_agent: GPT, host: "shop.example",
    page: "/orders/:id", method: "GET", status: 404, environment: "production", release: "1",
  }]);
  expect(srv.fetch).toHaveBeenCalledTimes(1);
});

it("works in Express, with the answer's status and the address from before the routers", async () => {
  const srv = fakeServer();
  const next = vi.fn();
  const answer = (ua: string | undefined) => {
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    server.botMiddleware({ dsn: DSN })({ method: "GET", url: "/7", originalUrl: "/blog/7?x=1", headers: { host: "shop.example", "user-agent": ua } }, res, next);
    res.statusCode = 410;
    res.emit("finish");
  };
  answer("ClaudeBot/1.0");
  answer(CHROME);
  answer(undefined);
  expect(next).toHaveBeenCalledTimes(3);
  await vi.waitFor(() => expect(srv.of("bot_request")).toHaveLength(2));
  expect(srv.of("bot_request")).toMatchObject([{ user_agent: "ClaudeBot/1.0", page: "/blog/:id", status: 410, host: "shop.example" }, { user_agent: "" }]);
});

it("does not turn a flood of bots into one of its own", async () => {
  const srv = fakeServer();
  const kept: Promise<unknown>[] = [];
  const o = { dsn: DSN, waitUntil: (p: Promise<unknown>) => void kept.push(p) };
  for (let i = 0; i < 100; i++) server.reportBot(request("https://shop.example/", GPT), o);
  await Promise.all(kept);
  expect(srv.of("bot_request")).toHaveLength(10);
  srv.fetch.mockImplementation(async () => new Response("{}", { headers: { "X-Tracova-Rate-Limits": "60:bot:rate_limit" } }));
  server.reportBot(request("https://shop.example/", GPT), o);
  await Promise.all(kept);
  server.reportBot(request("https://shop.example/", GPT), o);
  expect(srv.fetch).toHaveBeenCalledTimes(11);
});

it("never disturbs the application", async () => {
  vi.stubGlobal("fetch", async () => { throw new TypeError("down"); });
  const kept: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => void kept.push(p);
  expect(server.reportBot(request("https://shop.example/", GPT), { dsn: DSN, waitUntil })).toBe(true);
  expect(server.reportBot(request("https://shop.example/", GPT), { dsn: "nonsense", waitUntil })).toBe(true);
  expect(server.reportBot(request("https://shop.example/", GPT), { dsn: undefined })).toBe(true);
  expect(server.reportBot({} as Request, { dsn: DSN })).toBe(false);
  await expect(Promise.all(kept)).resolves.toBeDefined();
});
