# @tracova/react

Reports errors and performance of a React application to Tracova, with the steps before an error. React 17 or newer.

## Set up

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
```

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
| `service` | | Name in the log explorer |
| `beforeSend` | | Change an error event, or return `null` to drop it |
| `scrubKeys` | | More key fragments whose values are never sent |
| `breadcrumbs` | `true` | Console, network and navigation steps |
| `sessions` | `true` | Count page visits for the crash-free rate |
| `debug` | `false` | Print the SDK's own problems |

## Good to know

- **Privacy.** Values under keys such as `password`, `token` and `authorization` are replaced before sending, also in addresses. Request and response bodies are never read. Console messages and page addresses are recorded; page loads carry the user you set and the addresses of requests without their query. Turn `breadcrumbs` off, or edit them in `beforeSend`, if yours hold personal data.
- **Crash-free rate.** An uncaught error or rejection counts the visit as crashed; one that a boundary or you handled counts it as errored.
- **Limits.** At most 30 events in 10 seconds and 100 waiting; the rest is dropped and counted; an error takes the place of a waiting trace or log. What is waiting when the page closes is handed to the browser to send.
- **Content Security Policy:** add Tracova's address to `connect-src`. If the project restricts origins, add the site's.
