import { getClient, routeOf, type Client, type Transaction } from "@tracova/core";
import type { Moved } from "./browser";
import { startProfile } from "./profile";
import { observeVitals } from "./vitals";

// Vitals settle long after a page has loaded: its data is sent when the
// visitor leaves the page, or after this time.
const WAIT_FOR_VITALS = 30_000;
const MAX_RESOURCES = 50;

let named: { path: string; name: string } | undefined;

/** The page's name: from setRoute, else its path with ids taken out. */
export const pageName = (): string => (named?.path === location.pathname ? named.name : routeOf(location.pathname));

let open: Transaction | undefined;

/** Names the open page, e.g. "/orders/:orderId" from your router. Without it
 * the path is used, with numbers and other ids replaced by ":id". */
export function setRoute(name: string): void {
  const client = getClient();
  if (!client) return;
  named = { path: location.pathname, name };
  client.visits?.name(name);
  if (open) open.root.name = name;
}

/** Times page loads and navigations inside the application. */
export function pages(client: Client, profilesSampleRate?: number): { undo: () => void; moved: Moved } {
  const vitals = observeVitals();
  let waiting: Transaction | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const send = () => {
    clearTimeout(timer);
    vitals.stop();
    if (!waiting) return;
    Object.assign(waiting.measurements, vitals.read());
    client.sendTransaction(waiting);
    waiting = undefined;
  };
  let profile: ReturnType<typeof startProfile>;
  const load = client.tracing.page({ op: "pageload", name: pageName(), start: performance.timeOrigin }, (tx) => {
    profile?.(tx);
    addTimings(tx);
    waiting = tx;
    timer = setTimeout(send, WAIT_FOR_VITALS);
  });
  open = load;
  if (load?.sampled) profile = startProfile(client, profilesSampleRate);
  if (load) {
    const loaded = load.hold();
    const onLoad = () => setTimeout(() => loaded(performance.timeOrigin + (navigationTiming()?.loadEventEnd || performance.now())), 0);
    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });
  }

  const leave = () => {
    client.tracing.active?.finish();
    send();
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") leave();
  };
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", onVisibility);
  return {
    moved(from, to, replaced) {
      if (new URL(from).pathname === new URL(to).pathname) return;
      // A redirect while the page loads is still the same load.
      if (replaced && client.tracing.active && client.tracing.active === open) {
        open.root.name = pageName();
        return;
      }
      leave();
      let ended: ReturnType<typeof startProfile>;
      open = client.tracing.page({ op: "navigation", name: pageName() }, (tx) => {
        ended?.(tx);
        client.sendTransaction(tx);
      });
      if (open?.sampled) ended = startProfile(client, profilesSampleRate);
    },
    undo() {
      leave();
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", onVisibility);
      open = undefined;
      named = undefined;
    },
  };
}

const navigationTiming = () => performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;

/** Adds what the browser measured: the document, scripts, styles, images. */
function addTimings(tx: Transaction): void {
  if (!tx.sampled) return;
  const zero = performance.timeOrigin;
  const end = tx.root.end_! - zero;
  const add = (op: string, name: string, from: number, to: number) => {
    if (!(to > from) || from > end) return;
    tx.add({ op, name }, zero + from, zero + to);
  };
  const n = navigationTiming();
  if (n) {
    add("browser.request", "Request", n.requestStart, n.responseStart);
    add("browser.response", "Response", n.responseStart, n.responseEnd);
    add("browser.dom", "DOM ready", n.responseEnd, n.domContentLoadedEventEnd);
  }
  const resources = (performance.getEntriesByType?.("resource") ?? []) as PerformanceResourceTiming[];
  resources
    .filter((r) => !["fetch", "xmlhttprequest", "beacon"].includes(r.initiatorType))
    .slice(0, MAX_RESOURCES)
    .forEach((r) => add(`resource.${r.initiatorType || "other"}`, r.name.replace(/[?#].*$/, "").slice(0, 300), r.startTime, r.responseEnd));
}
