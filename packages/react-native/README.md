# @tracova/react-native

Reports JavaScript errors of a React Native or Expo app to Tracova, also those raised offline. React Native 0.70 or newer; no native code, so it works in Expo Go.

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

## Good to know

- **A fatal error** delays the end of the app by at most 1.5 seconds, to send the event. If that fails, it is sent at the next start.
- **Sessions.** Leaving the app for more than 30 seconds ends one. An uncaught error or rejection counts it as crashed.
- Without `storage`, unsent events are lost when the app ends.
