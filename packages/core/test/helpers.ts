import { vi } from "vitest";
import { Client, type Options, type Platform } from "../src";

export interface Item {
  type: string;
  body: any;
}

export type Answer = (n: number) => Response | undefined;

/** Replaces fetch by a server that keeps what it accepts. */
export function fakeServer(answer: Answer = () => undefined, settings: object = {}) {
  const items: Item[] = [];
  const urls: string[] = [];
  let n = 0;
  const fetch = vi.fn(async (url: string, init: { body: string | Blob } = { body: "" }) => {
    urls.push(url);
    if (url.includes("/config?")) return new Response(JSON.stringify(settings));
    const refused = answer(++n);
    if (refused) return refused;
    const text = typeof init.body === "string" ? init.body : await new Response(init.body.stream().pipeThrough(new DecompressionStream("gzip"))).text();
    items.push(...parse(text));
    return new Response('{"id":"x"}');
  });
  vi.stubGlobal("fetch", fetch);
  return { items, urls, fetch, of: (type: string) => items.filter((i) => i.type === type).map((i) => i.body) };
}

export function parse(envelope: string): Item[] {
  const lines = envelope.trimEnd().split("\n").slice(1).filter(Boolean);
  const out: Item[] = [];
  for (let i = 0; i < lines.length; i += 2) out.push({ type: JSON.parse(lines[i]!).type, body: JSON.parse(lines[i + 1]!) });
  return out;
}

export const DSN = "https://k1@tracova.test/p1";

export const client = (o: Options = {}, p: Partial<Platform> = {}) =>
  new Client({ dsn: DSN, release: "1.0", ...o }, { sdkName: "test", platform: "javascript", ...p });
