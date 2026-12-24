import type { Client } from "./client";
import { Histogram } from "./histogram";
import { background } from "./trace";

export type Attributes = Record<string, string | number | boolean>;

export interface MetricOptions {
  /** A UCUM code such as "ms" or "By". */
  unit?: string | undefined;
  attributes?: Attributes | undefined;
}

type Kind = "count" | "gauge" | "distribution";

interface Series {
  kind: Kind;
  name: string;
  unit: string | undefined;
  attributes: object[];
  value: number;
  histogram?: Histogram;
}

const EVERY = 60_000;
const MAX_SERIES = 500;
const DELTA = 1;

/** Adds measurements up: a series is one data point a minute, however often
 * it is measured. */
export class MetricBuffer {
  private series = new Map<string, Series>();
  private since = 0;
  private over = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly client: Client) {}

  add(kind: Kind, name: string, value: number, { unit, attributes = {} }: MetricOptions = {}): void {
    const { transport, scrub, log } = this.client;
    if (!transport || transport.isHeld("metric")) return;
    try {
      if (!name || !Number.isFinite(value) || (kind === "count" && value < 0)) return log(`metric ${name}: ${value} is not a value for it`);
      const clean = scrub.value(attributes) as Record<string, unknown>;
      const list = Object.keys(clean).sort().map((key) => ({ key, value: typeof clean[key] === "boolean" ? { boolValue: clean[key] } : { stringValue: String(clean[key]) } }));
      const id = JSON.stringify([kind, name, unit, list]);
      let s = this.series.get(id);
      if (!s) {
        if (this.series.size >= MAX_SERIES) {
          this.over++;
          return;
        }
        s = { kind, name, unit, attributes: list, value: 0, ...(kind === "distribution" ? { histogram: new Histogram() } : {}) };
        if (!this.series.size) this.since = Date.now();
        this.series.set(id, s);
        this.timer ??= background(() => this.send(), EVERY);
      }
      if (s.histogram) s.histogram.add(value);
      else s.value = kind === "count" ? s.value + value : value;
    } catch (err) {
      log("measurement lost", err);
    }
  }

  send(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const { transport, options: o, log } = this.client;
    if (this.over) {
      log(`metrics: over ${MAX_SERIES} series a minute, ${this.over} measurements dropped; does an attribute hold ids?`);
      transport?.discard("too_many_series", "metric", this.over);
      this.over = 0;
    }
    if (!this.series.size) return;
    const list = [...this.series.values()];
    this.series.clear();
    const start = nanos(this.since, "000000");
    const time = nanos(Math.max(Date.now(), this.since));
    const resource = { "service.name": o.service, "service.version": o.release, "deployment.environment.name": o.environment ?? "production" };
    const payload = JSON.stringify({
      resourceMetrics: [{
        resource: { attributes: Object.entries(resource).filter(([, v]) => v).map(([key, v]) => ({ key, value: { stringValue: v } })) },
        scopeMetrics: [{ metrics: list.map((s) => metric(s, start, time)) }],
      }],
    });
    transport?.add("metric", "metric", payload, { n: list.length });
  }
}

function metric(s: Series, startTimeUnixNano: string, timeUnixNano: string): object {
  const head = { name: s.name, unit: s.unit };
  const point = { startTimeUnixNano, timeUnixNano, attributes: s.attributes };
  if (s.histogram) return { ...head, exponentialHistogram: { aggregationTemporality: DELTA, dataPoints: [{ ...point, ...s.histogram.otlp() }] } };
  const dataPoints = [{ ...point, asDouble: s.value }];
  return s.kind === "gauge" ? { ...head, gauge: { dataPoints } } : { ...head, sum: { aggregationTemporality: DELTA, isMonotonic: true, dataPoints } };
}

// Two browsers may send the same series in the same millisecond, and the
// server takes equal times for a repetition: the digits below tell them apart.
const nanos = (ms: number, below = String(Math.floor(Math.random() * 1e6)).padStart(6, "0")) => `${ms}${below}`;
