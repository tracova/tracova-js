# @tracova/react

[![npm](https://img.shields.io/npm/v/@tracova/react?label=npm)](https://www.npmjs.com/package/@tracova/react)
[![CI](https://github.com/tracova/tracova-js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tracova/tracova-js/actions/workflows/ci.yml)
[![Types included](https://img.shields.io/npm/types/@tracova/react)](https://www.npmjs.com/package/@tracova/react)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/tracova/tracova-js/blob/main/LICENSE)

The official Tracova SDK for React in the browser. It reports errors and performance of your application, with the steps before an error and, if you want, a replay of them.

- **Errors** you did not catch, those while rendering, and those you report, with readable stack traces
- **Session replay** around errors, with text and inputs masked before they leave the browser
- **Performance:** page loads, navigations, requests and Core Web Vitals, in one trace with your backend
- **Traffic:** visits, clicks and bots, if you switch it on
- **"Report a problem":** what your users tell you, with the error and the replay it is about
- **Metrics, logs and release health**

React 17 or newer. TypeScript types are included.

**Contents:** [Quick start](#quick-start) · [Tutorial](#tutorial-see-an-error-with-its-source-line) · [Production checklist](#production-checklist) · [Stack traces](#readable-stack-traces) · [Context](#context) · [Session replay](#session-replay) · [Report a problem](#report-a-problem) · [Traffic](#traffic) · [Performance](#performance) · [Metrics](#metrics) · [Logs](#logs) · [Options](#options) · [Good to know](#good-to-know) · [Troubleshooting](#troubleshooting) · [Versions](#versions)

## Quick start

```bash
npm install @tracova/react
```

```tsx
import { ErrorBoundary, init } from "@tracova/react";

init({
  dsn: "https://<key>@<host>/<project_id>", // project settings → keys; safe to publish
  release: "shop@1.4.0",
  environment: "production",
});

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary fallback={({ eventId, reset }) => <p>Sorry. Reference: {eventId} <button onClick={reset}>Try again</button></p>}>
    <App />
  </ErrorBoundary>,
);
```

`init` catches uncaught errors and unhandled promise rejections. `ErrorBoundary` catches errors while rendering, which React keeps from the browser. Report what you handle yourself with `captureException(error)`.

Next.js and other server-rendered applications: call `init` in code that runs in the browser. On a server it does nothing.

## Tutorial: see an error with its source line

You need a project in Tracova, its DSN (settings → keys) and a CI token (settings → tokens).

**1. A new application:**

```bash
npm create vite@latest hello-tracova -- --template react-ts
cd hello-tracova && npm install && npm install @tracova/react
```

**2. Replace `src/main.tsx`:**

```tsx
import { ErrorBoundary, init, setUser } from "@tracova/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";

init({
  dsn: import.meta.env.VITE_TRACOVA_DSN,
  release: "hello@1.0.0",
  environment: "development",
  debug: true,
});
setUser({ id: "42" });

function Total({ prices }: { prices?: number[] }) {
  return <p>Total: {prices!.reduce((a, b) => a + b, 0)}</p>; // fails: there are no prices
}

function App() {
  const [open, setOpen] = useState(false);
  return (
    <ErrorBoundary fallback={({ eventId, reset }) => <p>Sorry. Reference: {eventId} <button onClick={reset}>Try again</button></p>}>
      <button onClick={() => setOpen(true)}>Show the total</button>
      {open && <Total />}
    </ErrorBoundary>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
```

**3. Let the build write source maps**, in `vite.config.ts`:

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react()], build: { sourcemap: "hidden" } });
```

**4. Build, upload the maps, start.** The [`tracova` command](https://github.com/tracova/tracova-cli#install) does the upload:

```bash
export VITE_TRACOVA_DSN='https://<key>@<host>/<project_id>'
npm run build
TRACOVA_DSN="$VITE_TRACOVA_DSN" TRACOVA_TOKEN='trc_pt_…' tracova sourcemaps upload dist --release hello@1.0.0
npm run preview
```

**5. Press the button**, then open the project's issues in Tracova. The issue shows the line in `Total` of `main.tsx`, not minified code, the click before it, and user `42`.

## Production checklist

- [ ] **`release`** is the version you deploy, and the same text in `init` and in `tracova sourcemaps upload`.
- [ ] **Source maps** are uploaded in the pipeline before the new version is live, and the `.map` files are not served.
- [ ] **`init` runs first**, before the application renders and before other scripts that may fail.
- [ ] **`ErrorBoundary`** is around the application, and around parts that may fail alone.
- [ ] **Content Security Policy** has Tracova's address in `connect-src`.
- [ ] **`tracePropagationTargets`** names your API if it has another origin, and the API allows the header `traceparent`.
- [ ] **Personal data:** look at one real event and one replay. `setUser` with an id is enough; an address is rarely needed.
- [ ] **The project's allowed origins** in Tracova hold your site's.
- [ ] **`debug` is off.**

## Readable stack traces

Production code is minified. Build source maps, upload them with the [`tracova` CLI](https://github.com/tracova/tracova-cli), and do not serve them. With Vite, set `build.sourcemap: "hidden"`:

```bash
vite build
tracova sourcemaps upload dist --release shop@1.4.0
find dist -name '*.map' -delete
```

`--release` must equal the `release` given to `init`. If the site is served under a path, add `--url-prefix ~/that/path`.

## Context

```ts
setUser({ id: "42" });            // null after sign-out
setTag("plan", "pro");            // searchable
setContext("order", { id: 7 });
addBreadcrumb({ category: "cart", message: "item added" });
captureMessage("stock is low", "warning");
captureException(error, { attachments: [{ filename: "order.json", contentType: "application/json", data: text }] });
```

To see the application's state beside each error, give `init` a function that returns it: `snapshot: () => ({ route, cart: store.getState().cart })`. Leave personal data out. Attachments are at most 640 KiB each; secret keys are filtered in the state and in JSON files, nothing else is.

## Session replay

```ts
init({ …, replay: true });
```

What is recorded is decided by the project's replay settings in Tracova: by default no whole visits, but for every error the 30 to 60 seconds before it and the 30 seconds after. The recorder (23 kB gzipped) is a separate file, loaded only when those settings ask for it.

**Text, inputs and readable attributes are masked in the browser**, so what they say never leaves it; layout, styles and images do. Secrets in links are removed. The project can unmask text or inputs, and name CSS selectors to mask or block. In your markup:

- `data-tracova-mask` masks an element also where text is shown;
- `data-tracova-block` replaces an element by an empty box, e.g. a photo.

Passwords, card fields and one-time codes are masked whatever the settings say. Not recorded: `<canvas>`, and frames of other origins.

## Report a problem

```tsx
import { ReportProblem } from "@tracova/react";

<ReportProblem />
```

A button and a dialog: what happened, and optionally a name and an address to answer. The report arrives in Tracova under "User reports", with the release, the page, the trace, the last error of the past ten minutes and, with `replay: true`, the replay.

| Property | Default | |
|---|---|---|
| `trigger` | a plain button | Your own button or link; it opens the dialog |
| `contact` | `"optional"` | `"required"`, or `"none"` to ask for no name or address |
| `eventId` | the last error | The error it is about, e.g. in an `ErrorBoundary`: `fallback={({ eventId }) => <ReportProblem eventId={eventId} />}` |
| `words` | English | Any of the dialog's texts, e.g. in another language |
| `className` | | Your style; without it, the browser's light or dark colours |
| `onSent` | | Called with the report's id |

If you gave `setUser` an email address, the dialog shows it, and the person can change or remove it before sending. The dialog is never part of a replay.

With a form of your own:

```ts
const id = captureUserReport({ message, email }); // also: kind, name, phone, eventId
```

It returns `""` when nothing is sent: no DSN, an empty message, or too many reports.

## Traffic

```ts
init({ dsn, analytics: true });
```

Tracova then shows who visits, where they come from, what they click and who is there now. Page views are counted when the address changes, too. `setRoute` names them after your routes.

**Consent.** This keeps a random id in `localStorage`, to tell new visitors from returning ones. Many countries want the visitor's consent for that. Asking is up to you:

```ts
init({ dsn, analytics: { waitForConsent: true } }); // nothing is stored, no visit is sent
setAnalyticsConsent(true);                          // on every page load once they agreed
setAnalyticsConsent(false);                         // they did not, or no longer: the id is deleted
```

**Clicks** on links, buttons and fields are counted by themselves, under the name the element has in your code, such as `button#pay`. Give a clearer one with `data-tracova-name="Pay"`; leave an area out with `data-tracova-block`. For what a click does not tell, call `track("signup")`. Use a few fixed names, never ids or personal data.

**Deleting somebody's visits.** `getVisitorId()` returns the id to enter in Tracova under Traffic.

### Bots

A bot that runs your JavaScript is reported as one and is no visitor. Most crawlers, such as GPTBot, ClaudeBot and AhrefsBot, do not run it: only your server sees them.

```ts
// Next.js (proxy.ts or middleware.ts), Cloudflare, Vercel: anything with a standard Request
import { reportBot } from "@tracova/react/server";

reportBot(request, { dsn, waitUntil: (p) => ctx.waitUntil(p) }); // returns whether it is a bot
```

```ts
// Express, before your routes
import { botMiddleware } from "@tracova/react/server";

app.use(botMiddleware({ dsn }));
```

It looks at the `User-Agent` and sends the bot's request: that name, the page, the method and, if known, the answer's status (`status` for `reportBot`). A person's request never leaves your server. Left out are requests for files such as scripts and images, and programs that are mostly your own: health checks of Kubernetes and AWS, and HTTP clients of Go and Node. At most 10 reports are on their way at a time; in a flood the rest is dropped.

A name is a claim: anybody can call themselves Googlebot. Do not give access because of it.

## Performance

Page loads and navigations are timed with their requests, scripts and Core Web Vitals (LCP, INP, CLS, FCP, TTFB). A request to your backend continues there: with [`tracova-go`](https://github.com/tracova/tracova-go), or anything that reads the `traceparent` header, one trace shows both sides.

- **Backend on another origin:** name it, and allow the header `traceparent` in its CORS answer. Otherwise the browser refuses the request.

  ```ts
  init({ …, tracePropagationTargets: ["https://api.example.com/"] });
  ```

- **Page names** are the path with ids replaced: `/orders/1234` is `/orders/:id`. Give your router's name instead with `setRoute("/orders/:orderId")`, after each navigation.
- **Your own steps:** `await startSpan({ op: "checkout", name: "price the cart" }, () => price(cart))`.
- **How many are recorded** is the project's setting in Tracova (10% unless changed); `tracesSampleRate` overrides it. `0` turns tracing off.
- A page's data is sent when the visitor leaves it, at the latest 30 seconds after it has loaded, because the vitals settle that late.

**CPU profiles** show which functions made a page slow. `profilesSampleRate: 0.1` profiles a tenth of the recorded page loads, in Chromium browsers only, and only if your server sends the page with the header `Document-Policy: js-profiling`. Functions have their minified names.

## Metrics

```ts
metrics.count("cart.items_added", 1, { source: "search" });
metrics.gauge("tabs.open", 3);
metrics.distribution("editor.save", 182, { unit: "ms", attributes: { format: "pdf" } });
```

They are added up and sent once a minute and when the page is left. Each combination of attribute values is a series: **never use ids or personal data as values**. Over 500 series a minute are dropped and counted.

## Logs

```ts
logger.info("coupon applied", { code: "SPRING" }); // debug, info, warn, error
```

Lines go to the log explorer, linked to the page's trace. They are not printed, and an error line is not an issue: use `captureException` for those.

## Options

| Option | Default | |
|---|---|---|
| `dsn` | | Without it nothing is sent, e.g. in development |
| `release`, `dist` | | Needed for source maps and release health |
| `environment` | `production` | |
| `sampleRate` | `1` | Share of events sent; the project's own rate applies after it |
| `tracesSampleRate` | the project's | Share of page loads recorded, 0 to 1 |
| `tracePropagationTargets` | own origin | More servers that get the trace header |
| `profilesSampleRate` | `0` | Share of the recorded page loads to profile |
| `analytics` | `false` | Count visits and clicks; `{ waitForConsent: true }` waits for `setAnalyticsConsent(true)` |
| `replay` | `false` | Record sessions as the project's settings say |
| `snapshot` | | Returns the state to show beside an error |
| `service` | | Name in the log explorer, and of metrics and profiles |
| `beforeSend` | | Change an error event, or return `null` to drop it |
| `scrubKeys` | | More key fragments whose values are never sent |
| `breadcrumbs` | `true` | Clicks, changed fields, console, network and navigation steps |
| `sessions` | `true` | Count page visits for the crash-free rate |
| `debug` | `false` | Print the SDK's own problems |

## Good to know

- **Privacy.** Values under keys such as `password`, `token` and `authorization` are replaced before sending, also in addresses. Request and response bodies are never read. Of a click or a changed field, the element's tag and its `id`, `data-testid`, `name` or classes are recorded, never its text or value; inside `data-tracova-block`, only the blocked element. Console messages and page addresses are recorded; page loads carry the user you set and the addresses of requests without their query. Turn `breadcrumbs` off, or edit them in `beforeSend`, if yours hold personal data.
- **Privacy of `analytics`.** A page view has the page's path without ids, the site the visitor came from without its query, the `utm_` parameters, language, time zone, screen size, the time in use, and the names of what was clicked. The rest of the address, texts, values and the user you set are not part of it. The visitor's id is a random one, renewed after 13 months; Tracova stores only a hash of it.
- **Crash-free rate.** An uncaught error or rejection counts the visit as crashed; one that a boundary or you handled counts it as errored.
- **Limits.** At most 30 events in 10 seconds and 100 waiting; the rest is dropped and counted; an error or a user's report takes the place of a waiting trace, log, metric or replay. What is waiting when the page closes is handed to the browser to send.
- **Content Security Policy:** add Tracova's address to `connect-src`. If the project restricts origins, add the site's.

## Troubleshooting

Start with `init({ …, debug: true })` and the browser's console.

| What you see | Usually |
|---|---|
| Nothing arrives | No DSN in that build: Vite only passes on variables that start with `VITE_` |
| Requests to Tracova are blocked | An ad blocker, or `connect-src` in the Content Security Policy |
| 403 from Tracova | The project restricts origins and yours is not in the list |
| Minified stack traces | `release` (or `dist`) differs between `init` and the upload, or the scripts are served under a path: use `--url-prefix` |
| The error only says "Script error." | A script of another origin: add `crossorigin="anonymous"` to its tag, and CORS headers to its answer |
| Requests to the API fail since tracing | The API does not allow the header `traceparent`: allow it, or remove the address from `tracePropagationTargets` |
| No replays | `replay: true` is missing, the project's replay settings are off, or no error happened |
| No visits in Traffic | `analytics` is not set, `setAnalyticsConsent(true)` was not called after `init`, or an ad blocker. In a browser driven by a program you are listed as a bot |
| A report is sent but not in Tracova | The Tracova server is older than user reports |
| Fewer page loads than visits | The project records 10% unless changed; try `tracesSampleRate: 1` in development |

Still stuck? [Open an issue](https://github.com/tracova/tracova-js/issues/new) with the version, the browser and the console output. **Remove the DSN first.**

## Versions

| `@tracova/react` | React | Browsers |
|---|---|---|
| 0.1 to 0.3 | 17 and newer | Those that support ES2019 |

- The version you use: `npm ls @tracova/react`. It is also part of every event.
- Update: `npm install @tracova/react@latest`.
- Versions follow [Semantic Versioning](https://semver.org). Below 1.0 a minor version may change the API: read the [changelog](https://github.com/tracova/tracova-js/blob/main/CHANGELOG.md) first.

## Links

[React Native SDK](https://github.com/tracova/tracova-js/tree/main/packages/react-native) · [Go SDK](https://github.com/tracova/tracova-go) · [Command line](https://github.com/tracova/tracova-cli) · [Contributing](https://github.com/tracova/tracova-js/blob/main/CONTRIBUTING.md) · [Security](https://github.com/tracova/tracova-js/blob/main/SECURITY.md) · [MIT](https://github.com/tracova/tracova-js/blob/main/LICENSE)
