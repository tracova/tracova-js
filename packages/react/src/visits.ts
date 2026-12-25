import { isBot, routeOf, Visits, withoutQuery, type Arrival, type Click, type Client, type Data, type VisitorStore } from "@tracova/core";
import type { Moved } from "./browser";
import { describe, hit } from "./clicks";
import { BLOCK } from "./masking";

const KEY = "tracova.visitor";
const NAME = "data-tracova-name";
// Narrower than for breadcrumbs: a click beside the buttons of a page part is not one on it.
const CONTROL = "button,a[href],input,select,textarea,label,summary,option,"
  + ["button", "link", "tab", "menuitem", "option", "checkbox", "radio", "switch"].map((r) => `[role="${r}"]`).join();
const FILE = /\.(pdf|zip|rar|7z|gz|tgz|dmg|pkg|exe|msi|apk|deb|rpm|iso|csv|tsv|xlsx?|docx?|pptx?|odt|ods|epub|ics|mp3|mp4|mov|avi|wav)$/i;
const SIGNS = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart", "wheel"];

/** Counts page views, clicks and actions, or reports the bot that is here. */
export function visits(client: Client, analytics: { waitForConsent?: boolean } | true): { undo: () => void; moved: Moved } {
  const automated = navigator.webdriver === true;
  const v = new Visits(client, {
    store: store(client), arrival: arrival(), about, hidden: document.visibilityState === "hidden",
    waitForConsent: analytics !== true && analytics.waitForConsent === true,
    ...(automated || isBot(navigator.userAgent) ? { bot: { automated, user_agent: navigator.userAgent } } : {}),
  });
  client.visits = v;
  const place = () => ({ page: routeOf(location.pathname) });

  const onSign = () => v.touch();
  const onClick = (e: Event) => {
    try {
      const c = clickOf(e);
      if (c) v.click(c);
    } catch (err) {
      client.log("click lost", err);
    }
  };
  const onVisibility = () => (document.visibilityState === "hidden" ? v.hide() : v.show());
  const onHide = () => v.hide();
  const onShow = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    v.show();
    v.open(place()); // back from the back/forward cache: a page view like any other
  };
  // The visitor said no in another tab.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY && e.newValue === null) v.consent(false);
  };
  const quiet = { capture: true, passive: true };
  for (const s of SIGNS) window.addEventListener(s, onSign, quiet);
  window.addEventListener("click", onClick, true); // before the application's handler, which may stop it
  window.addEventListener("pagehide", onHide);
  window.addEventListener("pageshow", onShow);
  window.addEventListener("storage", onStorage);
  document.addEventListener("visibilitychange", onVisibility);
  v.open(place());
  return {
    moved(from, to, replaced) {
      if (new URL(from).pathname === new URL(to).pathname) return;
      if (replaced) v.replace(place());
      else v.open(place());
    },
    undo() {
      v.leave();
      for (const s of SIGNS) window.removeEventListener(s, onSign, quiet);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

/** localStorage, so that the tabs share a visit; memory where it is blocked. */
function store(client: Client): VisitorStore {
  let memory: string | null = null;
  const safely = <T>(f: () => T, otherwise: () => T): T => {
    try {
      return f();
    } catch (err) {
      client.log("no localStorage: a visitor is known on this page only", err);
      return otherwise();
    }
  };
  return {
    read: () => memory ?? safely(() => localStorage.getItem(KEY), () => null),
    write: (value) => safely(() => localStorage.setItem(KEY, value), () => void (memory = value)),
    remove() {
      memory = null;
      safely(() => localStorage.removeItem(KEY), () => {});
    },
  };
}

/** Of the address only the utm_ parameters are read. */
function arrival(): Arrival {
  const q = new URLSearchParams(location.search);
  const campaign: Arrival["campaign"] = {};
  for (const [name, as] of [["source", "source"], ["medium", "medium"], ["campaign", "name"], ["term", "term"], ["content", "content"]] as const) {
    const value = q.get(`utm_${name}`);
    if (value) campaign[as] = value.slice(0, 200);
  }
  return { ...(document.referrer ? { referrer: address(document.referrer) } : {}), ...(Object.keys(campaign).length ? { campaign } : {}) };
}

/** Host and path. */
const address = (url: string): string => withoutQuery(url).replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").slice(0, 500);

const about = (): Data => ({
  host: location.host, language: navigator.language, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  screen_width: screen.width, screen_height: screen.height,
});

/** What was clicked, if it is something to click. */
function clickOf(e: Event): Click | undefined {
  const at = hit(e);
  if (!at || at.closest(BLOCK)) return undefined;
  const named = at.closest(`[${NAME}]`);
  const control = at.closest(CONTROL);
  // The browser clicks the label's field next: once is enough.
  if (control instanceof HTMLLabelElement && control.control && control.control !== at) return undefined;
  const el = named ?? control;
  if (!el) return undefined;
  const chosen = named?.getAttribute(NAME)?.trim();
  return { name: chosen || describe(el), ...(chosen ? { named: true } : {}), ...destination(at.closest("a[href]") ?? el.querySelector(":scope > a[href]")) };
}

function destination(a: Element | null): Pick<Click, "kind" | "target"> {
  if (!a) return { kind: "control" };
  let to: URL;
  try {
    to = new URL(a.getAttribute("href") ?? "", document.baseURI);
  } catch {
    return { kind: "link" };
  }
  if (!/^https?:$/.test(to.protocol)) return { kind: "link" }; // mailto: and tel: hold somebody's address
  if (a.hasAttribute("download") || FILE.test(to.pathname)) return { kind: "download", target: address(to.href) };
  return to.origin === location.origin ? { kind: "link" } : { kind: "outbound", target: address(to.href) };
}
