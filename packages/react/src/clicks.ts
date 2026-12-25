import type { Client } from "@tracova/core";
import { BLOCK } from "./masking";

type Undo = () => void;

const CONTROL = "button,a,input,select,textarea,label,summary,option,[role],[data-testid]";
const MAX_NAME = 80;

/** Notes what is clicked and which fields are changed: how the element is
 * named in the page's code, never its text or value. */
export function clickCrumbs(client: Client): Undo {
  const add = (category: string, el: Element) => client.addBreadcrumb({ type: "user", category, message: describe(el) });
  const onClick = guarded(client, (e) => {
    const el = target(e);
    // The browser clicks the label's field next: one step is enough.
    if (el && !(el instanceof HTMLLabelElement && el.control)) add("ui.click", el);
  });
  const onChange = guarded(client, (e) => {
    const el = target(e);
    // A box or a radio button was already noted as a click.
    if (el && !(el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type))) add("ui.input", el);
  });
  // In the capture phase: before the application's handler, which may fail
  // or stop the event.
  window.addEventListener("click", onClick, true);
  window.addEventListener("change", onChange, true);
  return () => {
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("change", onChange, true);
  };
}

const guarded = (client: Client, f: (e: Event) => void) => (e: Event) => {
  try {
    f(e);
  } catch (err) {
    client.log("breadcrumb lost", err);
  }
};

/** What was clicked itself, also inside a web component. */
export const hit = (e: Event): Element | undefined => {
  const at = e.composedPath()[0] ?? e.target;
  return at instanceof Element ? at : undefined;
};

/** The control that was meant, not the icon in it; of a blocked part of the
 * page only the part itself. */
function target(e: Event): Element | undefined {
  const at = hit(e);
  if (!at) return undefined;
  let blocked = at.closest(BLOCK);
  for (let outer = blocked; outer; outer = outer.parentElement?.closest(BLOCK) ?? null) blocked = outer;
  return blocked ?? at.closest(CONTROL) ?? at;
}

/** Such as button#pay, input[name="city"], a.nav.active or, for one without
 * a name of its own, li.product > button. */
export function describe(el: Element): string {
  const own = name(el);
  const around = own === el.localName && el.parentElement?.closest("[id],[data-testid],[class]");
  return around && around !== document.body && around !== document.documentElement ? `${name(around)} > ${own}` : own;
}

function name(el: Element): string {
  const tag = el.localName;
  const attribute = (key: string) => el.getAttribute(key)?.slice(0, MAX_NAME);
  const id = attribute("id");
  if (id) return `${tag}#${id}`;
  for (const key of ["data-testid", "name"]) {
    const value = attribute(key);
    if (value) return `${tag}[${key}="${value}"]`;
  }
  const classes = Array.from(el.classList).slice(0, 2).map((c) => `.${c.slice(0, MAX_NAME)}`).join("");
  const more = attribute("type") ?? attribute("role");
  return tag + classes + (classes || !more ? "" : `[${attribute("type") ? "type" : "role"}="${more}"]`);
}
