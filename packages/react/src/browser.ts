import { pageName } from "./pages";
import type { Client, Data, TracovaEvent } from "@tracova/core";

type Undo = () => void;
export type Moved = (from: string, to: string, replaced: boolean) => void;

/** Reports uncaught errors and unhandled promise rejections. */
export function globalHandlers(client: Client): Undo {
  const onError = (e: ErrorEvent) => {
    // Resource load failures have no message; "Script error." is a script of
    // another origin, about which the browser tells nothing.
    if (e.error == null && (!e.message || e.message === "Script error.")) return;
    client.captureException(e.error ?? e.message, { mechanism: { type: "onerror", handled: false } });
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    client.captureException(e.reason, { mechanism: { type: "onunhandledrejection", handled: false } });
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

/** Calls each when the address changes without a page load. */
export function navigation(...each: Moved[]): Undo {
  let from = location.href;
  const changed = (replaced: boolean) => {
    const to = location.href;
    if (to === from) return;
    const before = from;
    from = to;
    for (const f of each) f(before, to, replaced);
  };
  const undo = (["pushState", "replaceState"] as const).map((name) => {
    const original = history[name];
    const wrapped: typeof original = function (this: History, ...args) {
      original.apply(this, args);
      changed(name === "replaceState");
    };
    history[name] = wrapped;
    return () => {
      if (history[name] === wrapped) history[name] = original;
    };
  });
  const onPop = () => changed(false);
  window.addEventListener("popstate", onPop);
  return () => {
    undo.forEach((u) => u());
    window.removeEventListener("popstate", onPop);
  };
}

export const navigationCrumbs = (client: Client): Moved => (from, to) =>
  client.addBreadcrumb({ type: "navigation", category: "navigation", message: path(client.scrub.url(to)), data: { from: client.scrub.url(from), to: client.scrub.url(to) } });

const path = (url: string): string => (url.startsWith(`${location.origin}/`) ? url.slice(location.origin.length) : url);

/** Counts page visits, and sends what is waiting before the page goes. */
export function lifecycle(client: Client, sessions: boolean): Undo {
  let session = sessions ? client.startSession() : undefined;
  const beacon = () => {
    client.drain();
    client.transport?.beacon((url, body) => navigator.sendBeacon?.(url, body) ?? false);
  };
  const onHide = () => {
    session?.end();
    beacon();
  };
  const onShow = (e: PageTransitionEvent) => {
    if (e.persisted && sessions) session = client.startSession(); // back from the back/forward cache
  };
  // On phones a hidden page may be ended without any further event.
  const onVisibility = () => {
    if (document.visibilityState === "hidden") beacon();
  };
  const onOnline = () => client.transport?.wake();
  window.addEventListener("pagehide", onHide);
  window.addEventListener("pageshow", onShow);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  return () => {
    window.removeEventListener("pagehide", onHide);
    window.removeEventListener("pageshow", onShow);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
  };
}

/** The server reads browser and system from the User-Agent header. */
export const contexts = (): Record<string, Data> => ({
  culture: { locale: navigator.language, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  device: { screen_width_pixels: screen.width, screen_height_pixels: screen.height },
});

export const fields = (): Partial<TracovaEvent> => ({ request: { url: location.href }, transaction: pageName() });
