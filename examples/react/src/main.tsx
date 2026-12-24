import { ErrorBoundary, init, logger, metrics, ReportProblem, setUser } from "@tracova/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { totalOf } from "./cart";

// Another origin gets the trace header only when it is named here.
const api = import.meta.env.VITE_API ?? "http://localhost:8099";
init({ dsn: import.meta.env.VITE_TRACOVA_DSN, release: import.meta.env.VITE_RELEASE, environment: "development", debug: true,
  tracesSampleRate: 1, service: "example-web", tracePropagationTargets: [api],
  replay: true, profilesSampleRate: 1, snapshot: () => ({ route: location.pathname, cart: { items: 2 } }) });
setUser({ id: "user-42" });

function Cart() {
  return <p>Total: {totalOf(undefined)}</p>;
}

function App() {
  const [open, setOpen] = useState(false);
  return (
    <main>
      <h1>Tracova React example</h1>
      <input placeholder="Your name" defaultValue="Ada Lovelace" />
      <button id="render" onClick={() => setOpen(true)}>Fail while rendering</button>
      <button id="handler" onClick={() => { throw new Error("failed in a click handler"); }}>Fail in a handler</button>
      <button id="promise" onClick={() => void fetch("/missing.json").then(() => Promise.reject(new Error("failed in a promise")))}>Fail in a promise</button>
      <button id="api" onClick={() => { logger.info("calling the API", { button: "api" }); metrics.count("api.calls", 1, { button: "api" }); void fetch(`${api}/ok`); }}>Call the API</button>
      <ReportProblem trigger={<button id="report">Report a problem</button>} />
      <ErrorBoundary fallback={({ eventId, reset }) => <p>Sorry. Reference: {eventId} <button onClick={reset}>Try again</button></p>}>
        {open && <Cart />}
      </ErrorBoundary>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
// For automated checks: ?click=render,handler,promise
new URLSearchParams(location.search).get("click")?.split(",").forEach((id, i) => setTimeout(() => document.getElementById(id)?.click(), 300 * (i + 1)));
