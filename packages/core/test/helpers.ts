import { vi } from "vitest";
import { Client, type Options, type Platform } from "../src";

export interface Item {
  type: string;
  header: any;
  /** Undefined when the payload is not JSON. */
  body: any;
  raw: Uint8Array;
}

export type Answer = (n: number) => Response | undefined;

/** Replaces fetch by a server that keeps what it accepts. */
export function fakeServer(answer: Answer = () => undefined, settings: object = {}) {
  const items: Item[] = [];
  const urls: string[] = [];
  let n = 0;
  const fetch = vi.fn(async (url: string, init: { body: string | Blob | Uint8Array<ArrayBuffer> } = { body: "" }) => {
    urls.push(url);
    if (url.includes("/config?")) return new Response(JSON.stringify(settings));
    const refused = answer(++n);
    if (refused) return refused;
    const body = init.body instanceof Blob ? await new Response(init.body.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() : init.body;
    if (url.includes("/otlp/v1/metrics?")) {
      items.push({ type: "metrics", header: {}, body: JSON.parse(Buffer.from(body as string).toString()), raw: new Uint8Array() });
    } else items.push(...parse(body));
    return new Response('{"id":"x"}');
  });
  vi.stubGlobal("fetch", fetch);
  return { items, urls, fetch, of: (type: string) => items.filter((i) => i.type === type).map((i) => i.body) };
}

/** Reads the framing the way Ingest does. */
export function parse(envelope: string | ArrayBuffer | Uint8Array): Item[] {
  let rest = typeof envelope === "string" ? Buffer.from(envelope) : Buffer.from(envelope as ArrayBuffer);
  const line = () => {
    const end = rest.indexOf(10);
    const l = end < 0 ? rest : rest.subarray(0, end);
    rest = end < 0 ? Buffer.alloc(0) : rest.subarray(end + 1);
    return l;
  };
  line();
  const out: Item[] = [];
  while (rest.length) {
    const h = line();
    if (!h.length) continue;
    const header = JSON.parse(h.toString());
    let raw: Buffer;
    if (header.length === undefined) raw = line();
    else [raw, rest] = [rest.subarray(0, header.length), rest.subarray(header.length)];
    let body: any;
    try {
      body = JSON.parse(raw.toString());
    } catch {
      // a file
    }
    out.push({ type: header.type, header, body, raw: new Uint8Array(raw) });
  }
  return out;
}

export const DSN = "https://k1@tracova.test/p1";

export const client = (o: Options = {}, p: Partial<Platform> = {}) =>
  new Client({ dsn: DSN, release: "1.0", ...o }, { sdkName: "test", platform: "javascript", ...p });
