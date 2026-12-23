import type { Exception, Frame } from "./types";

const MAX_FRAMES = 100;
const MAX_CAUSES = 5;

// "at fn (url:1:2)", "at async url:1:2", Hermes "at fn (address at file:1:2)"
const v8 = /^\s*at (?:(.+?) \()?(?:address at )?(?:async )?(.+?)(?::(\d+))?(?::(\d+))?\)?\s*$/;
// Firefox and Safari: "fn@url:1:2"
const gecko = /^\s*(.*?)@(.*?)(?::(\d+))?(?::(\d+))?\s*$/;

/** Reads error.stack of V8, Hermes, Firefox and Safari; oldest call first. */
export function parseStack(stack: string | undefined): Frame[] {
  const frames: Frame[] = [];
  for (const line of (stack ?? "").split("\n")) {
    if (line.length > 2000) continue;
    const m = /^\s*at /.test(line) ? v8.exec(line) : line.includes("@") ? gecko.exec(line) : null;
    if (!m) continue;
    const filename = m[2] ?? "";
    // The message may hold such lines; a real frame has a position or is native.
    if (!m[3] && !/native/.test(filename)) continue;
    const frame: Frame = {
      function: (m[1] ?? "").replace(/^async /, "") || "?",
      filename,
      in_app: !/native|\/node_modules\/|^(chrome|moz|safari-web)-extension:|^node:/.test(filename),
    };
    if (m[3]) frame.lineno = Number(m[3]);
    if (m[4]) frame.colno = Number(m[4]);
    frames.push(frame);
    if (frames.length === MAX_FRAMES) break;
  }
  return frames.reverse();
}

const isError = (v: unknown): v is Error =>
  v instanceof Error || (typeof v === "object" && v !== null && "message" in v && "stack" in v);

/** Turns anything thrown into a chain: causes first, the thrown value last. */
export function exceptionsOf(thrown: unknown, mechanism: Exception["mechanism"], fix: (f: Frame) => Frame, fallbackStack?: string): Exception[] {
  const chain: Exception[] = [];
  let v: unknown = thrown;
  const seen = new Set<unknown>();
  while (chain.length < MAX_CAUSES && v !== undefined && v !== null && !seen.has(v)) {
    seen.add(v);
    if (!isError(v)) {
      if (chain.length === 0) break;
      chain.unshift({ type: "Error", value: describe(v) });
      break;
    }
    const frames = parseStack(v.stack).map(fix);
    chain.unshift({ type: v.name || "Error", value: String(v.message), ...(frames.length ? { stacktrace: { frames } } : {}) });
    v = (v as { cause?: unknown }).cause;
  }
  if (chain.length === 0) {
    const frames = parseStack(fallbackStack).map(fix);
    chain.push({ type: "NonError", value: describe(thrown), ...(frames.length ? { stacktrace: { frames } } : {}) });
  }
  if (mechanism) chain[chain.length - 1]!.mechanism = mechanism;
  return chain;
}

// Keys only: the values of a thrown object may be private.
function describe(v: unknown): string {
  if (typeof v !== "object" || v === null) return String(v);
  const message = (v as { message?: unknown }).message;
  return typeof message === "string" ? message : `Object with keys: ${Object.keys(v).slice(0, 20).join(", ") || "(none)"}`;
}
