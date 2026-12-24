import type { Client, Transaction } from "@tracova/core";

// https://wicg.github.io/js-self-profiling, in Chromium browsers.
interface Trace {
  samples: { timestamp: number }[];
}
interface Profiler {
  stop(): Promise<Trace>;
}

const MAX_CHARS = 600_000; // the server takes 640 KiB
const SAMPLE_EVERY = 10;
const MAX_SAMPLES = 6000; // more than the 30 s a page load is watched

/** Records where a page load's CPU time goes; returns what ends and sends it.
 * undefined: not chosen, or this browser or page does not allow it. */
export function startProfile(client: Client, rate: number | undefined): ((tx: Transaction) => void) | undefined {
  const { Profiler } = globalThis as { Profiler?: new (o: { sampleInterval: number; maxBufferSize: number }) => Profiler };
  if (!rate || !Profiler || Math.random() >= rate) return undefined;
  let running: Profiler;
  try {
    running = new Profiler({ sampleInterval: SAMPLE_EVERY, maxBufferSize: MAX_SAMPLES });
  } catch (err) {
    client.log('no profile: the page needs the header "Document-Policy: js-profiling"', err);
    return undefined;
  }
  return (tx) => {
    running.stop().then((trace) => {
      if (!tx.sampled || trace.samples.length < 2) return;
      const { service, release, environment = "production" } = client.options;
      const payload = JSON.stringify(trace);
      if (payload.length > MAX_CHARS) return client.transport?.discard("too_large", "profile");
      client.transport?.add("profile", "profile", payload, {
        header: {
          format: "sampled", platform: "javascript", service, release, environment, transaction: tx.root.name,
          started_at: (performance.timeOrigin + trace.samples[0]!.timestamp) / 1000, trace_id: tx.traceId, span_id: tx.root.id,
        },
      });
    }).catch((err) => client.log("profile lost", err));
  };
}
