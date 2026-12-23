type Measurements = Record<string, { value: number; unit: string }>;

interface Shift extends PerformanceEntry {
  value: number;
  hadRecentInput: boolean;
}

interface Interaction extends PerformanceEntry {
  interactionId?: number;
}

const KEPT_INTERACTIONS = 10;

/** Collects the Core Web Vitals, by the definitions of web.dev. */
export function observeVitals(): { read(): Measurements; stop(): void } {
  // A page opened in the background paints when it is looked at: its times
  // would say nothing about its speed.
  if (document.visibilityState === "hidden") return { read: () => ({}), stop() {} };
  const found: Measurements = {};
  const ms = (name: string, value: number) => (found[name] = { value: Math.round(value * 10) / 10, unit: "millisecond" });
  const observers: { observer: PerformanceObserver; take(entries: PerformanceEntryList): void }[] = [];
  const observe = (type: string, take: (entries: PerformanceEntryList) => void, more = {}): boolean => {
    if (typeof PerformanceObserver !== "function" || !PerformanceObserver.supportedEntryTypes?.includes(type)) return false;
    try {
      const observer = new PerformanceObserver((list) => take(list.getEntries()));
      observer.observe({ type, buffered: true, ...more } as PerformanceObserverInit);
      observers.push({ observer, take });
      return true;
    } catch {
      return false; // an option this browser does not know
    }
  };

  observe("paint", (es) => es.forEach((e) => e.name === "first-contentful-paint" && ms("fcp", e.startTime)));
  observe("largest-contentful-paint", (es) => es.forEach((e) => ms("lcp", e.startTime)));

  // The worst burst of shifts: at most 1 s apart, at most 5 s long.
  let burst = 0, from = 0, last = 0, worst = 0;
  const shifts = observe("layout-shift", (es) => {
    for (const e of es as Shift[]) {
      if (e.hadRecentInput) continue;
      if (burst && e.startTime - last < 1000 && e.startTime - from < 5000) burst += e.value;
      else [burst, from] = [e.value, e.startTime];
      last = e.startTime;
      worst = Math.max(worst, burst);
    }
  });

  // The slowest interaction, leaving out one for every 50.
  const slowest = new Map<number, number>();
  observe("event", (es) => {
    for (const e of es as Interaction[]) {
      if (!e.interactionId) continue;
      slowest.set(e.interactionId, Math.max(slowest.get(e.interactionId) ?? 0, e.duration));
      if (slowest.size > KEPT_INTERACTIONS) {
        const [quickest] = [...slowest].reduce((a, b) => (b[1] < a[1] ? b : a));
        slowest.delete(quickest);
      }
    }
  }, { durationThreshold: 40 });

  const stop = () => {
    for (const { observer, take } of observers.splice(0)) {
      take(observer.takeRecords());
      observer.disconnect();
    }
  };
  return {
    stop,
    read() {
      const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (nav && nav.responseStart > 0) ms("ttfb", nav.responseStart);
      if (shifts) found.cls = { value: Math.round(worst * 10_000) / 10_000, unit: "none" };
      const durations = [...slowest.values()].sort((a, b) => b - a);
      const count = (performance as { interactionCount?: number }).interactionCount ?? durations.length;
      const inp = durations[Math.min(durations.length - 1, Math.floor(count / 50))];
      if (inp !== undefined) ms("inp", inp);
      return found;
    },
  };
}
