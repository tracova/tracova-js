import type { Client } from "@tracova/core";

export type Recorder = (typeof import("@rrweb/record"))["record"];
/** An event of rrweb, as far as it is read here. */
export interface RecordedEvent {
  type: number;
  timestamp: number;
  data: unknown;
}

/** The project's replay settings, as the server gives them to SDKs. */
export interface ReplaySettings {
  session_sample_rate: number;
  error_sample_rate: number;
  max_duration_s: number;
  recording_mode: string;
  mask_all_text: boolean;
  mask_all_inputs: boolean;
  mask_rules: { action: string; selector: string }[];
  trigger_conditions: { levels: string[] };
}

const MASK = "[data-tracova-mask]";
export const BLOCK = "[data-tracova-block]";
// Whatever the settings say, these are never recorded.
const SECRET_FIELD = /passw|passcode|secret|token|otp|one-time|pin\b|cvv|cvc|csc|card-?_?(num|no)|cc-|iban|ssn/i;
// Attributes a visitor can read, or hears.
const TEXT = ["title", "alt", "placeholder", "aria-label", "aria-description", "aria-valuetext", "aria-placeholder", "aria-roledescription", "label", "value", "summary", "content"];
const LINKS = ["href", "xlink:href", "src", "action", "formaction", "poster", "data", "cite", "srcset", "imagesrcset"];

const stars = (s: string): string => s.replace(/\S/g, "*");

export interface Masking {
  masked: boolean;
  options: {
    maskAllInputs: true;
    maskInputFn: (text: string, el: HTMLElement) => string;
    maskTextSelector: string;
    maskTextFn: (text: string) => string;
    blockSelector: string;
  };
  /** Cleans what the recorder leaves readable; changes e. */
  clean(e: RecordedEvent): void;
}

/** Turns the project's rules into the recorder's. */
export function masking(client: Client, s: ReplaySettings): Masking {
  const all = (action: string, own: string): { selector: string; valid: boolean } => {
    const rules = s.mask_rules.filter((r) => r.action === action).map((r) => r.selector);
    const good = rules.filter(isSelector);
    return { selector: [own, ...good].join(","), valid: good.length === rules.length };
  };
  const mask = all("mask", MASK);
  const block = all("block", BLOCK);
  // A rule that cannot be read protects something: rather hide everything.
  const broken = !mask.valid || !block.valid;
  if (broken) client.log("a mask rule is not a CSS selector: all text and inputs are masked");
  const allText = s.mask_all_text || broken;
  const allInputs = s.mask_all_inputs || broken;

  const url = (raw: string): string => {
    if (/^(mailto|tel|sms):/i.test(raw)) return allText ? raw.replace(/:.*/, ":") : raw;
    return /^(data|blob):/i.test(raw) ? raw : client.scrub.url(raw);
  };
  const attributes = (a: Record<string, unknown>): void => {
    for (const k of TEXT) if (allText && typeof a[k] === "string") a[k] = stars(a[k] as string);
    if (allInputs && typeof a.value === "string") a.value = stars(a.value);
    for (const k of LINKS) if (typeof a[k] === "string") a[k] = url(a[k] as string);
  };
  const node = (n: unknown): void => {
    const { attributes: a, childNodes } = n as { attributes?: Record<string, unknown>; childNodes?: unknown[] };
    if (a) attributes(a);
    childNodes?.forEach(node);
  };
  return {
    masked: allText && allInputs,
    options: {
      maskAllInputs: true,
      maskInputFn: (text, el) => {
        if (secretField(el)) return text && "********"; // not even the length
        return allInputs || el.closest?.(mask.selector) ? stars(text) : text;
      },
      maskTextSelector: allText ? "*" : mask.selector,
      maskTextFn: stars,
      blockSelector: block.selector,
    },
    clean(e) {
      const d = e.data as { href?: string; node?: unknown; adds?: { node: unknown }[]; attributes?: { attributes: Record<string, unknown> }[] };
      if (typeof d?.href === "string") d.href = client.scrub.url(d.href);
      if (d?.node) node(d.node);
      d?.adds?.forEach((x) => node(x.node));
      if (Array.isArray(d?.attributes)) d.attributes.forEach((x) => attributes(x.attributes));
    },
  };
}

function secretField(el: HTMLElement): boolean {
  const a = (name: string) => el.getAttribute?.(name) ?? "";
  // rrweb keeps the type of a password field that is being shown as text.
  return a("type") === "password" || el.hasAttribute?.("data-rr-is-password") || SECRET_FIELD.test(`${a("autocomplete")} ${a("name")} ${a("id")}`);
}

function isSelector(s: string): boolean {
  try {
    document.createDocumentFragment().querySelector(s);
    return s.trim() !== "";
  } catch {
    return false;
  }
}
