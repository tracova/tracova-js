# @tracova/react

Reports errors of a React application to Tracova, with the steps before them. React 17 or newer.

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

## Options

| Option | Default | |
|---|---|---|
| `dsn` | | Without it nothing is sent, e.g. in development |
| `release`, `dist` | | Needed for source maps and release health |
| `environment` | `production` | |
| `sampleRate` | `1` | Share of events sent; the project's own rate applies after it |
| `beforeSend` | | Change an event, or return `null` to drop it |
| `scrubKeys` | | More key fragments whose values are never sent |
| `breadcrumbs` | `true` | Console, network and navigation steps |
| `sessions` | `true` | Count page visits for the crash-free rate |
| `debug` | `false` | Print the SDK's own problems |

## Good to know

- **Privacy.** Values under keys such as `password`, `token` and `authorization` are replaced before sending, also in addresses. Request and response bodies are never read. Console messages and page addresses are recorded: turn `breadcrumbs` off, or edit them in `beforeSend`, if yours hold personal data.
- **Crash-free rate.** An uncaught error or rejection counts the visit as crashed; one that a boundary or you handled counts it as errored.
- **Limits.** At most 30 events in 10 seconds and 100 waiting; the rest is dropped and counted. What is waiting when the page closes is handed to the browser to send.
- **Content Security Policy:** add Tracova's address to `connect-src`. If the project restricts origins, add the site's.
