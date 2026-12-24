// Buckets are 9% wide at first; a wider range of values makes them wider.
const START_SCALE = 3;
const MAX_WIDTH = 160;

/** Counts values in buckets whose width grows with the value, as
 * OpenTelemetry's exponential histogram: any range fits, without choosing
 * bounds. Bucket i holds (base^i, base^(i+1)], base = 2^(2^-scale). */
export class Histogram {
  private scale = START_SCALE;
  private count = 0;
  private zero = 0;
  private sum = 0;
  private min = Infinity;
  private max = -Infinity;
  private positive = new Map<number, number>();
  private negative = new Map<number, number>();

  add(v: number): void {
    this.count++;
    this.sum += v;
    this.min = Math.min(this.min, v);
    this.max = Math.max(this.max, v);
    if (v === 0) {
      this.zero++;
      return;
    }
    const buckets = v > 0 ? this.positive : this.negative;
    const i = Math.ceil(Math.log2(Math.abs(v)) * 2 ** this.scale) - 1;
    buckets.set(i, (buckets.get(i) ?? 0) + 1);
    while (width(this.positive) > MAX_WIDTH || width(this.negative) > MAX_WIDTH) {
      this.scale--;
      this.positive = halve(this.positive);
      this.negative = halve(this.negative);
    }
  }

  /** The fields of an OTLP data point; 64-bit integers are strings there. */
  otlp(): object {
    return {
      count: String(this.count), sum: this.sum, min: this.min, max: this.max, scale: this.scale, zeroCount: String(this.zero),
      ...(this.positive.size ? { positive: dense(this.positive) } : {}), ...(this.negative.size ? { negative: dense(this.negative) } : {}),
    };
  }
}

const lowest = (m: Map<number, number>) => Math.min(...m.keys());
const width = (m: Map<number, number>) => (m.size ? Math.max(...m.keys()) - lowest(m) + 1 : 0);

function halve(m: Map<number, number>): Map<number, number> {
  const out = new Map<number, number>();
  m.forEach((n, i) => out.set(i >> 1, (out.get(i >> 1) ?? 0) + n));
  return out;
}

function dense(m: Map<number, number>) {
  const offset = lowest(m);
  return { offset, bucketCounts: Array.from({ length: width(m) }, (_, i) => String(m.get(offset + i) ?? 0)) };
}
