# @tracova/react-native

[![npm](https://img.shields.io/npm/v/@tracova/react-native?label=npm)](https://www.npmjs.com/package/@tracova/react-native)
[![CI](https://github.com/tracova/tracova-js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tracova/tracova-js/actions/workflows/ci.yml)
[![Types included](https://img.shields.io/npm/types/@tracova/react-native)](https://www.npmjs.com/package/@tracova/react-native)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/tracova/tracova-js/blob/main/LICENSE)

The official Tracova SDK for React Native and Expo. It reports JavaScript errors and performance of your app, also what happens offline.

- **Errors** you did not catch, those while rendering, and those you report, with readable stack traces
- **Offline:** what cannot be sent waits on the device and goes out later
- **Performance:** screens with their requests, in one trace with your backend
- **Traffic:** visits, screens and actions, if you switch it on
- **Metrics, logs and release health**

React Native 0.70 or newer. No native code, so it works in Expo Go. TypeScript types are included.

> **Not covered yet:** crashes in native code (Swift, Objective-C, Kotlin, Java, C++).

**Contents:** [Quick start](#quick-start) · [Tutorial](#tutorial-an-error-from-your-phone) · [Production checklist](#production-checklist) · [Stack traces](#readable-stack-traces) · [Screens and requests](#screens-and-requests) · [Traffic](#traffic) · [State, files and metrics](#state-files-and-metrics) · [Reports from your users](#reports-from-your-users) · [Options](#options) · [Good to know](#good-to-know) · [Troubleshooting](#troubleshooting) · [Versions](#versions)

## Quick start

```bash
npx expo install @tracova/react-native @react-native-async-storage/async-storage
```

First thing in the entry file:

```tsx
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ErrorBoundary, init } from "@tracova/react-native";

init({
  dsn: "https://<key>@<host>/<project_id>",
  release: "shop@1.4.0",
  dist: "57",                                // build number
  storage: AsyncStorage,                     // keeps unsent events across restarts
  app: { version: "1.4.0", build: "57" },
});
```

`init` catches uncaught errors and, with Hermes (the default engine), unhandled promise rejections. Wrap the app in `ErrorBoundary` for errors while rendering. `captureException`, `setUser`, `setTag`, `setContext`, `addBreadcrumb` and the options work as in [`@tracova/react`](https://github.com/tracova/tracova-js/tree/main/packages/react).

## Tutorial: an error from your phone

You need a project in Tracova and its DSN (settings → keys).

**1. A new Expo app:**

```bash
npx create-expo-app@latest hello-tracova --template blank-typescript
cd hello-tracova
npx expo install @tracova/react-native @react-native-async-storage/async-storage
```

**2. Replace `App.tsx`,** with your DSN in it:

```tsx
import AsyncStorage from "@react-native-async-storage/async-storage";
import { captureException, ErrorBoundary, init, setUser } from "@tracova/react-native";
import { Button, Text, View } from "react-native";

init({
  dsn: "https://<key>@<host>/<project_id>",
  release: "hello@1.0.0",
  environment: "development",
  storage: AsyncStorage,
  debug: true,
});
setUser({ id: "42" });

export default function App() {
  return (
    <ErrorBoundary fallback={({ eventId }) => <Text>Sorry. Reference: {eventId}</Text>}>
      <View style={{ flex: 1, justifyContent: "center", gap: 12 }}>
        <Button title="Report an error" onPress={() => captureException(new Error("card declined"))} />
        <Button title="Throw an error" onPress={() => { throw new Error("nobody caught this"); }} />
      </View>
    </ErrorBoundary>
  );
}
```

**3. Start it** with `npx expo start`, open it on your phone and press both buttons. A phone cannot reach `localhost` of your computer: a Tracova that runs there needs the computer's address in the DSN.

**4. Look at the project's issues in Tracova.** There are two, with the device, the system's version and user `42`.

**5. Try it offline.** Turn on flight mode, press "Report an error", close the app. Turn flight mode off and open it again: the event arrives.

## Production checklist

- [ ] **`release` and `dist`** are the app's version and build number, the same in `init` and in the upload of source maps.
- [ ] **Source maps** of both platforms are uploaded for every build, and for every over-the-air update.
- [ ] **`storage`** is set, or events from before a crash or offline are lost.
- [ ] **`init` runs first**, in the entry file.
- [ ] **`ErrorBoundary`** is around the app.
- [ ] **`setRoute`** is called on navigation: errors then say on which screen they happened.
- [ ] **Personal data:** look at one real event. Screenshots that you attach are not masked.
- [ ] **The stores' privacy forms** (App Store, Google Play) mention crash and performance data.
- [ ] **`debug` is off.**

## Readable stack traces

Upload each platform's source map under these fixed names; the SDK reports every bundle by them. `--release` and `--dist` must equal those given to `init`.

```bash
# Android: android/app/build/generated/sourcemaps/react/release/index.android.bundle.map
tracova sourcemaps upload <map> --name '~/index.android.bundle.map' --kind hermes_map --release shop@1.4.0 --dist 57

# iOS: build with the variable SOURCEMAP_FILE=/tmp/main.jsbundle.map
tracova sourcemaps upload /tmp/main.jsbundle.map --name '~/index.ios.bundle.map' --kind hermes_map --release shop@1.4.0 --dist 57
```

An over-the-air update has other source maps: give it its own `release` or `dist`.

## Screens and requests

Say which screen is open, e.g. with React Navigation:

```tsx
const nav = useNavigationContainerRef();
<NavigationContainer ref={nav} onReady={() => setRoute(nav.getCurrentRoute()!.name)} onStateChange={() => setRoute(nav.getCurrentRoute()!.name)}>
```

A screen's loading is then timed with its requests, and errors carry the screen's name. Name your servers, so that the trace continues there: `tracePropagationTargets: ["https://api.example.com/"]`. `startSpan`, `logger` and `tracesSampleRate` work as in [`@tracova/react`](https://github.com/tracova/tracova-js/tree/main/packages/react#performance). App start, slow frames and native work are not measured.

## Traffic

```ts
init({ dsn, analytics: true, storage: AsyncStorage });
setRoute("Checkout"); // on every screen: this is what is counted
track("order_placed"); // an action that matters
```

Tracova then shows how many people use the app, which screens they open and who is there now. There is no page to listen to, so taps are not counted by themselves: use `track` with a few fixed names, never ids or personal data.

It keeps a random id in `storage`, to tell new people from returning ones. Many countries want consent for that. With `analytics: { waitForConsent: true }` nothing is stored and no visit is sent until `setAnalyticsConsent(true)`, which you call on every start after `init`; `false` deletes the id. `getVisitorId()` returns it for somebody who asks you to delete their visits.

Without `storage`, every start of the app counts as a new person.

## State, files and metrics

`snapshot`, `attachments` and `metrics` work as in [`@tracova/react`](https://github.com/tracova/tracova-js/tree/main/packages/react#context). For a picture of the screen beside an error you handle, take it with a library such as `react-native-view-shot` and attach it:

```ts
captureException(error, { attachments: [{ filename: "screen.jpg", contentType: "image/jpeg", type: "screenshot", data: bytes }] });
```

It shows what is on the screen, unmasked. Files are not kept across restarts, only the event is. Session replay and CPU profiles are for browsers only.

## Reports from your users

```ts
const id = captureUserReport({ message, email }); // also: kind ("problem" or "question"), name, phone, eventId
```

Call it from a form of your own. The report arrives in Tracova under "User reports", with the release, the screen, the trace and the last error of the past ten minutes. What is written offline goes out later. It returns `""` when nothing is sent.

## Options

Those of [`@tracova/react`](https://github.com/tracova/tracova-js/tree/main/packages/react#options) except `replay` and `profilesSampleRate`, and:

| Option | Default | |
|---|---|---|
| `storage` | | Keeps unsent events, and the id for `analytics`, across restarts; pass `AsyncStorage` |
| `app` | | `{ version, build }` of the app, shown with each event |
| `breadcrumbs` | `true` | Console, network and app-state steps |
| `sessions` | `true` | Count uses of the app for the crash-free rate |

## Good to know

- **A fatal error** delays the end of the app by at most 1.5 seconds, to send the event. If that fails, it is sent at the next start.
- **Sessions.** Leaving the app for more than 30 seconds ends one. An uncaught error or rejection counts it as crashed.
- Without `storage`, unsent events are lost when the app ends.

## Troubleshooting

Start with `init({ …, debug: true })` and the output of Metro.

| What you see | Usually |
|---|---|
| Nothing arrives from a phone | The DSN has `localhost`; or it is `http://`, which release builds refuse by default |
| Minified stack traces | `release` or `dist` differs from the upload, or `--name` is not exactly the one below [Readable stack traces](#readable-stack-traces) |
| Unhandled rejections are missing | The app does not use Hermes |
| Events are lost when the app closes | `storage` is not set |
| No visits in Traffic | `analytics` is not set, `setRoute` is not called, or consent is waited for |
| A crash is missing | It was in native code, which is not covered yet |

Still stuck? [Open an issue](https://github.com/tracova/tracova-js/issues/new) with the version, the platform and the output. **Remove the DSN first.**

## Versions

| `@tracova/react-native` | React Native | React | Expo Go |
|---|---|---|---|
| 0.1 to 0.3 | 0.70 and newer | 17 and newer | Yes |

- The version you use: `npm ls @tracova/react-native`. It is also part of every event.
- Update: `npx expo install @tracova/react-native@latest`.
- Versions follow [Semantic Versioning](https://semver.org). Below 1.0 a minor version may change the API: read the [changelog](https://github.com/tracova/tracova-js/blob/main/CHANGELOG.md) first.

## Links

[React SDK](https://github.com/tracova/tracova-js/tree/main/packages/react) · [Go SDK](https://github.com/tracova/tracova-go) · [Command line](https://github.com/tracova/tracova-cli) · [Contributing](https://github.com/tracova/tracova-js/blob/main/CONTRIBUTING.md) · [Security](https://github.com/tracova/tracova-js/blob/main/SECURITY.md) · [MIT](https://github.com/tracova/tracova-js/blob/main/LICENSE)
