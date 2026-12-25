import type { Client } from "./client";
import { uuid } from "./id";
import type { Data } from "./types";
import { VISIT_ENDS_AFTER, Visitor, type Arrival, type Visit, type VisitorStore } from "./visitor";

/** The page or screen that is open. */
export interface Place {
  /** Its path without ids, or the screen's name. */
  page: string;
  /** The router's name for it. */
  route?: string;
}

export interface Click {
  name: string;
  /** The name was chosen for this, with data-tracova-name. */
  named?: boolean;
  kind: "control" | "link" | "outbound" | "download";
  /** Where an outbound link or a download leads, without query. */
  target?: string;
}

export interface VisitsOptions {
  store: VisitorStore;
  waitForConsent: boolean;
  /** Where this start of the application came from. */
  arrival?: Arrival;
  /** What every message says about the device. */
  about: () => Data;
  /** The page is hidden, or the app in the background. */
  hidden?: boolean;
  /** Open means in use: an app cannot hear every touch, but its phone locks. */
  alwaysInUse?: boolean;
  /** Resolves when the store can be read. */
  ready?: Promise<void>;
  /** Not a person: what to say about it. It is reported, and nothing is stored. */
  bot?: Data;
}

interface View {
  id: string;
  visit: Visit;
  place: Place;
  started: number;
  sequence: number;
  /** Milliseconds in use until counted. */
  active: number;
  counted: number;
  /** Last sign of the visitor. */
  used: number;
  ended: boolean;
  clicks: Map<string, Click & { count: number }>;
  actions: Map<string, number>;
}

// A redirect or the router's name comes within this time, so one message says it all.
const OPEN_AFTER = 1000;
const RESUME_AFTER = 5000;
// Tracova counts somebody as here for two minutes after a message.
const EVERY = 60_000;
// Without a sign for longer, the page is open but nobody reads it.
const IN_USE_FOR = 60_000;
// The server takes no more.
const MAX_DIFFERENT = 50;
const MAX_CLICK_NAME = 200;
const MAX_ACTION_NAME = 100;

/** Counts the pages a visitor opens and what is done there. A view is sent
 * when it opens, once a minute while it is looked at, and when it ends; each
 * message holds all of it, and the server keeps the one with the highest
 * sequence. */
export class Visits {
  private readonly visitor: Visitor;
  private allowed: boolean;
  private ready: boolean;
  private hidden: boolean;
  private arrival: Arrival;
  private place: Place | undefined;
  private view: View | undefined;
  /** Actions from before the first page. */
  private early = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly client: Client, private readonly o: VisitsOptions) {
    this.visitor = new Visitor(o.store);
    this.allowed = !o.waitForConsent;
    this.ready = !o.ready;
    this.hidden = o.hidden ?? false;
    this.arrival = o.arrival ?? {};
    void o.ready?.then(() => {
      this.ready = true;
      this.begin();
    });
  }

  /** What getVisitorId answers. */
  get visitorId(): string | undefined {
    return this.visitor.id;
  }

  /** Another page or screen is open. */
  open(place: Place): void {
    if (this.o.bot) return this.reportBot(place, this.o.bot);
    this.leave();
    this.view = undefined;
    this.place = place;
    this.begin();
  }

  /** The address was replaced: while a page opens, that is a redirect. */
  replace(place: Place): void {
    if (this.o.bot) return;
    if (!this.view || this.view.sequence > 0) return this.open(place);
    this.place = this.view.place = place;
  }

  /** The router's name for the open page. */
  name(route: string): void {
    if (this.place) this.place.route = route;
  }

  consent(agreed: boolean): void {
    if (agreed) {
      if (this.allowed) return;
      this.allowed = true;
      this.begin();
      return;
    }
    this.allowed = false;
    clearTimeout(this.timer);
    this.view = undefined;
    this.early.clear();
    this.client.transport?.drop("page_view");
    this.visitor.forget();
  }

  click(c: Click): void {
    const v = this.view;
    const name = c.name.trim().slice(0, MAX_CLICK_NAME);
    if (!v || !name) return;
    const key = [name, c.kind, c.target].join("\n");
    const known = v.clicks.get(key);
    if (known) known.count++;
    else if (v.clicks.size < MAX_DIFFERENT) v.clicks.set(key, { ...c, name, count: 1 });
  }

  track(action: string): void {
    const name = String(action ?? "").trim().slice(0, MAX_ACTION_NAME);
    if (!name || !this.allowed || this.o.bot) return;
    if (this.view?.ended) this.touch(); // it may be another visit by now
    const to = this.view?.actions ?? this.early;
    if (to.has(name) || to.size < MAX_DIFFERENT) to.set(name, (to.get(name) ?? 0) + 1);
    if (this.view?.ended) this.send(true); // hidden: nothing else would send it
  }

  /** A sign of the visitor, such as a key or a move of the mouse. */
  touch(): void {
    const v = this.view;
    if (!v || this.hidden) return;
    const now = Date.now();
    if (v.ended) return this.resume(v, now);
    if (now - v.used < 1000 && now >= v.used) return;
    this.count(v, now);
    v.used = now;
  }

  hide(): void {
    this.leave();
    this.hidden = true;
  }

  show(): void {
    if (!this.hidden) return;
    this.hidden = false;
    if (this.view) this.resume(this.view, Date.now());
    else this.begin();
  }

  /** Sends the last of the open view. */
  leave(): void {
    clearTimeout(this.timer);
    if (this.view && !this.view.ended) this.send(true);
  }

  private begin(): void {
    if (!this.allowed || !this.ready || this.hidden || !this.place || this.view) return;
    const now = Date.now();
    const visit = this.visitor.visit(now, this.arrival);
    this.arrival = {}; // a later visit in this tab did not come from there
    this.view = {
      id: uuid(), visit, place: this.place, started: now, sequence: 0, active: 0, counted: now, used: now, ended: false,
      clicks: new Map(), actions: this.early,
    };
    this.early = new Map();
    this.schedule(OPEN_AFTER);
  }

  /** The visitor is back at a page that had ended. */
  private resume(v: View, now: number): void {
    if (!this.visitor.goesOn(v.visit, now)) {
      this.view = undefined; // all of it was sent
      this.begin();
      return;
    }
    v.ended = false;
    v.counted = v.used = now;
    this.schedule(RESUME_AFTER);
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const idle = !this.o.alwaysInUse && Date.now() - (this.view?.used ?? 0) >= VISIT_ENDS_AFTER;
      this.send(idle);
      if (!idle) this.schedule(EVERY);
    }, ms);
  }

  private count(v: View, now: number): void {
    const until = this.o.alwaysInUse ? now : Math.min(now, v.used + IN_USE_FOR);
    if (!v.ended && until > v.counted) v.active += until - v.counted;
    v.counted = now;
  }

  private send(ended: boolean): void {
    const v = this.view;
    const { transport, options, scrub, log } = this.client;
    if (!v || !transport) return;
    try {
      const now = Date.now();
      this.count(v, now);
      v.ended = ended;
      const idle = !this.o.alwaysInUse && now - v.used >= VISIT_ENDS_AFTER;
      this.visitor.seen(v.visit, idle ? v.used : now);
      const { visitor, id, first, referrer, campaign } = v.visit;
      const sequence = v.sequence++;
      const payload = JSON.stringify({
        ...(scrub.value({
          ...this.o.about(), ...v.place, referrer, campaign, release: options.release, environment: options.environment ?? "production",
          clicks: [...v.clicks.values()], actions: Array.from(v.actions, ([name, count]) => ({ name, count })),
        }) as Data),
        view_id: v.id, visit_id: id, visitor_id: visitor, first_visit: first, sequence, ended,
        started_at: new Date(v.started).toISOString(), timestamp: new Date(now).toISOString(), active_seconds: Math.round(v.active / 100) / 10,
      });
      // A newer message holds all of an older one; the first is the one that is charged.
      transport.add("visit", "page_view", payload, sequence ? { replaces: v.id } : {});
    } catch (err) {
      log("page view lost", err);
    }
  }

  private reportBot(place: Place, bot: Data): void {
    const { transport, options, log } = this.client;
    try {
      const { host } = this.o.about();
      transport?.add("bot", "bot_request", JSON.stringify({
        request_id: uuid(), timestamp: new Date().toISOString(), seen_by: "browser", ...bot, host, page: place.page,
        release: options.release, environment: options.environment ?? "production",
      }));
    } catch (err) {
      log("bot not reported", err);
    }
  }
}
