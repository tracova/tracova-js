import { uuid } from "./id";

/** Where a visitor's id is kept. Its functions must not throw. */
export interface VisitorStore {
  read(): string | null;
  write(value: string): void;
  remove(): void;
}

/** What brought a visitor here. */
export interface Arrival {
  /** Host and path only. */
  referrer?: string;
  campaign?: Partial<Record<"source" | "medium" | "name" | "term" | "content", string>>;
}

/** One visit of one visitor. Every page of it says where it began. */
export interface Visit extends Arrival {
  visitor: string;
  /** When the visitor's id was made. */
  made: number;
  id: string;
  /** Last use, by any tab. */
  seen: number;
  /** The visitor's id was made in this visit. */
  first: boolean;
}

export const VISIT_ENDS_AFTER = 30 * 60_000;
const RENEW_AFTER = 395 * 86_400_000; // 13 months
const ID = /^[0-9a-f-]{36}$/;

/** The visitor of this browser or app. The store is read each time: another
 * tab may have changed it. */
export class Visitor {
  constructor(private readonly store: VisitorStore) {}

  get id(): string | undefined {
    return this.load()?.visitor;
  }

  /** The visit that is going on, else a new one that began with from. */
  visit(now: number, from: Arrival): Visit {
    const last = this.load();
    if (last && isOpen(last, now)) return this.keep({ ...last, seen: now });
    const known = last && now - last.made < RENEW_AFTER;
    return this.keep({ visitor: known ? last.visitor : uuid(), made: known ? last.made : now, id: uuid(), seen: now, first: !known, ...from });
  }

  /** Whether v is still the visit that is going on. */
  goesOn(v: Visit, now: number): boolean {
    const last = this.load();
    return last?.id === v.id && isOpen(last, now);
  }

  seen(v: Visit, at: number): void {
    const last = this.load();
    if (last?.id === v.id && at > last.seen) this.keep({ ...last, seen: at });
  }

  forget(): void {
    this.store.remove();
  }

  private keep(v: Visit): Visit {
    this.store.write(JSON.stringify(v));
    return v;
  }

  private load(): Visit | undefined {
    try {
      const v = JSON.parse(this.store.read() || "null") as Visit | null;
      return v && ID.test(v.visitor) && ID.test(v.id) && v.made > 0 && v.seen > 0 ? v : undefined;
    } catch {
      return undefined; // not ours
    }
  }
}

// Either way: the clock may have been set back.
const isOpen = (v: Visit, now: number): boolean => Math.abs(now - v.seen) < VISIT_ENDS_AFTER;
