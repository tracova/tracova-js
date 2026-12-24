# Tracova for JavaScript

[![CI](https://github.com/tracova/tracova-js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tracova/tracova-js/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/tracova/tracova-js?label=release)](https://github.com/tracova/tracova-js/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The official JavaScript SDKs of Tracova: errors, session replay, performance, metrics, logs and release health for web and mobile apps.

> [!IMPORTANT]
> **Not on npm yet.** The first version, 0.1.0, is being prepared. Until its version shows in the table below, `npm install` does not work: do not install a package with these names from anywhere else.

## Packages

| Package | Version | For | Guide |
|---|---|---|---|
| **`@tracova/react`** | [![npm](https://img.shields.io/npm/v/@tracova/react?label=)](https://www.npmjs.com/package/@tracova/react) | React 17+ in the browser | [README](packages/react) |
| **`@tracova/react-native`** | [![npm](https://img.shields.io/npm/v/@tracova/react-native?label=)](https://www.npmjs.com/package/@tracova/react-native) | React Native 0.70+ and Expo | [README](packages/react-native) |
| `@tracova/core` | [![npm](https://img.shields.io/npm/v/@tracova/core?label=)](https://www.npmjs.com/package/@tracova/core) | What both share; comes with them | [README](packages/core) |

The three always have the same version.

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
  <ErrorBoundary fallback={<p>Something went wrong.</p>}>
    <App />
  </ErrorBoundary>,
);
```

Then follow a tutorial: [React, an error with its source line](packages/react#tutorial-see-an-error-with-its-source-line) or [React Native, an error from your phone](packages/react-native#tutorial-an-error-from-your-phone). Each guide has a production checklist and a troubleshooting table.

## What each package does

| | React | React Native |
|---|:---:|:---:|
| Uncaught errors and promise rejections | ✅ | ✅ (rejections: Hermes) |
| `ErrorBoundary` | ✅ | ✅ |
| Breadcrumbs, user, tags, contexts, attachments, state snapshot | ✅ | ✅ |
| Readable stack traces from source maps | ✅ | ✅ |
| Unsent events survive a restart | | ✅ |
| Traces of pages or screens, and into the backend | ✅ | ✅ |
| Core Web Vitals | ✅ | |
| Session replay | ✅ | |
| CPU profiles | ✅ (Chromium) | |
| Metrics, logs, release health | ✅ | ✅ |
| Crashes in native code | | not yet |

## Example

[`examples/react`](examples/react) fails in every way there is, records replays and calls the example server of [`tracova-go`](https://github.com/tracova/tracova-go). [How to run it](CONTRIBUTING.md#try-it-against-a-running-tracova).

## Other SDKs

[Go](https://github.com/tracova/tracova-go) · [Command line and CI](https://github.com/tracova/tracova-cli)

## Contributing and licence

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT](LICENSE)
