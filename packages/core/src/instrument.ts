import type { Client } from "./client";
import { network, type NetworkOptions } from "./network";
import type { Level } from "./types";

type Undo = () => void;

/** Watches the console and the network; returns the undo. */
export function instrument(client: Client, o: NetworkOptions = { breadcrumbs: true, tracing: false }): Undo {
  const undo = [network(client, o)];
  if (o.breadcrumbs) undo.push(consoleCrumbs(client));
  return () => undo.forEach((u) => u());
}

function safely(f: () => void): void {
  try {
    f();
  } catch {
    // a breadcrumb is never worth breaking the application
  }
}

function consoleCrumbs(client: Client): Undo {
  if (typeof console === "undefined") return () => {};
  const levels: Record<"info" | "log" | "warn" | "error", Level> = { info: "info", log: "info", warn: "warning", error: "error" };
  const undo = (Object.keys(levels) as (keyof typeof levels)[]).map((name) => {
    const original = console[name];
    if (typeof original !== "function") return () => {};
    let inside = false;
    const wrapped = (...args: unknown[]) => {
      if (!inside) {
        inside = true;
        safely(() => client.addBreadcrumb({ type: "log", category: "console", level: levels[name], message: args.map((a) => text(client, a)).join(" ").slice(0, 1000) }));
        inside = false;
      }
      original.apply(console, args);
    };
    console[name] = wrapped;
    return () => {
      if (console[name] === wrapped) console[name] = original;
    };
  });
  return () => undo.forEach((u) => u());
}

function text(client: Client, v: unknown): string {
  if (typeof v === "string") return v;
  const safe = client.scrub.value(v);
  return typeof safe === "string" ? safe : JSON.stringify(safe) ?? "undefined";
}
