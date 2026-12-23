import type { TracovaEvent } from "./types";

const FILTERED = "[Filtered]";
const MAX_DEPTH = 8;
const MAX_ITEMS = 200;
const MAX_STRING = 8192;

// Compared with keys reduced to lower-case letters and digits, as fragments:
// "X-Api-Key" contains "apikey". The server filters again with the project's
// own list.
const SECRET_KEYS = ["password", "passwd", "secret", "token", "apikey", "authorization", "cookie", "creditcard",
  "cardnumber", "cvv", "privatekey", "sessionid"];

const reduce = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface Scrubber {
  value(v: unknown): unknown;
  url(raw: string): string;
  event(e: TracovaEvent): TracovaEvent;
}

export function createScrubber(extra: string[] = []): Scrubber {
  const keys = SECRET_KEYS.concat(extra.map(reduce).filter(Boolean));
  const secret = (key: string) => {
    const k = reduce(key);
    return keys.some((s) => k.includes(s));
  };

  /** A JSON-safe copy: bounded, without cycles, secrets replaced. */
  const copy = (v: unknown, depth: number, parents: unknown[]): unknown => {
    switch (typeof v) {
      case "string":
        return v.length > MAX_STRING ? v.slice(0, MAX_STRING) + "…" : v;
      case "number":
        return Number.isFinite(v) ? v : String(v);
      case "boolean":
        return v;
      case "undefined":
        return undefined;
      case "object":
        break;
      default:
        return `[${typeof v}]`;
    }
    if (v === null) return null;
    if (parents.includes(v)) return "[Circular]";
    if (depth >= MAX_DEPTH) return "[…]";
    try {
      if (v instanceof Date) return Number.isNaN(v.getTime()) ? "Invalid Date" : v.toISOString();
      if (v instanceof Error) return `${v.name}: ${v.message}`;
      const inside = parents.concat([v]);
      if (Array.isArray(v)) return v.slice(0, MAX_ITEMS).map((x) => copy(x, depth + 1, inside) ?? null);
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).slice(0, MAX_ITEMS)) {
        out[k] = secret(k) ? FILTERED : copy((v as Record<string, unknown>)[k], depth + 1, inside);
      }
      return out;
    } catch {
      return "[unreadable]"; // a getter or proxy that throws
    }
  };

  const url = (raw: string) =>
    raw
      .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, "$1")
      .replace(/([?&#;])([^=&#;?]+)=([^&#;]*)/g, (all, sep: string, k: string) => (secret(safeDecode(k)) ? `${sep}${k}=${FILTERED}` : all));

  return {
    url,
    value: (v) => copy(v, 0, []),
    event(e) {
      const out = copy(e, 0, []) as TracovaEvent;
      if (e.request) out.request = { ...out.request!, url: url(e.request.url) };
      return out;
    },
  };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
