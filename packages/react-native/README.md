# @tracova/react-native

Reports JavaScript errors and performance of a React Native or Expo app to Tracova, also what happens offline. React Native 0.70 or newer; no native code, so it works in Expo Go.

**Not covered yet:** crashes in native code (Swift, Objective-C, Kotlin, Java, C++).

## Set up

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

`init` catches uncaught errors and, with Hermes (the default engine), unhandled promise rejections. Wrap the app in `ErrorBoundary` for errors while rendering. `captureException`, `setUser`, `setTag`, `setContext`, `addBreadcrumb` and the options work as in [`@tracova/react`](../react).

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

A screen's loading is then timed with its requests, and errors carry the screen's name. Name your servers, so that the trace continues there: `tracePropagationTargets: ["https://api.example.com/"]`. `startSpan`, `logger` and `tracesSampleRate` work as in [`@tracova/react`](../react#performance). App start, slow frames and native work are not measured.

## State, files and metrics

`snapshot`, `attachments` and `metrics` work as in [`@tracova/react`](../react#context). For a picture of the screen beside an error you handle, take it with a library such as `react-native-view-shot` and attach it:

```ts
captureException(error, { attachments: [{ filename: "screen.jpg", contentType: "image/jpeg", type: "screenshot", data: bytes }] });
```

It shows what is on the screen, unmasked. Files are not kept across restarts, only the event is. Session replay and CPU profiles are for browsers only.

## Good to know

- **A fatal error** delays the end of the app by at most 1.5 seconds, to send the event. If that fails, it is sent at the next start.
- **Sessions.** Leaving the app for more than 30 seconds ends one. An uncaught error or rejection counts it as crashed.
- Without `storage`, unsent events are lost when the app ends.
