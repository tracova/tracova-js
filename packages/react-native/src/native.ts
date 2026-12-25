import type { Client, Data, Frame, QueueStore } from "@tracova/core";
import { AppState, Dimensions, Platform } from "react-native";

type Undo = () => void;

/** AsyncStorage, or anything with its methods. */
export interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

const KEY = "tracova.queue";
const NEW_SESSION_AFTER = 30_000;

export const storeOf = (s: Storage): QueueStore => ({ load: () => s.getItem(KEY), save: (v) => s.setItem(KEY, v) });

type Handler = (error: unknown, isFatal?: boolean) => void;

interface RNGlobal {
  ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(h: Handler): void };
  HermesInternal?: {
    hasPromise?: () => boolean;
    enablePromiseRejectionTracker?: (o: { allRejections: boolean; onUnhandled: (id: number, reason: unknown) => void }) => void;
  } | null;
  __DEV__?: boolean;
}

const rn = globalThis as unknown as RNGlobal;

/** Reports uncaught JavaScript errors, then hands them to the handler that
 * was there: the red box in development, the end of the app in production. */
export function globalHandlers(client: Client): Undo {
  const utils = rn.ErrorUtils;
  let undo: Undo = () => {};
  if (utils) {
    const previous = utils.getGlobalHandler();
    const handler: Handler = (error, isFatal) => {
      client.captureException(error, { level: isFatal ? "fatal" : "error", mechanism: { type: "onerror", handled: false } });
      if (!isFatal || rn.__DEV__) return previous?.(error, isFatal);
      // The app is about to end: wait until the event is sent, or at least
      // stored for the next start.
      const rest = () => previous?.(error, isFatal);
      Promise.all([client.transport?.saved(), client.flush(1500)]).then(rest, rest);
    };
    utils.setGlobalHandler(handler);
    undo = () => {
      if (utils.getGlobalHandler() === handler) utils.setGlobalHandler(previous);
    };
  }
  const hermes = rn.HermesInternal;
  if (hermes?.hasPromise?.()) {
    hermes.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, reason) => {
        client.captureException(reason, { mechanism: { type: "onunhandledrejection", handled: false } });
        // This tracker replaces React Native's own development warning.
        if (rn.__DEV__) console.warn("Possible unhandled promise rejection:", reason);
      },
    });
  }
  return undo;
}

/** Counts uses of the app: leaving it for over 30 s ends one. */
export function lifecycle(client: Client, sessions: boolean): Undo {
  let session = sessions ? client.startSession() : undefined;
  let left = 0;
  const sub = AppState.addEventListener("change", (state) => {
    client.addBreadcrumb({ type: "navigation", category: "app.lifecycle", message: state });
    if (state === "background") {
      left = Date.now();
      session?.end();
      client.tracing.active?.finish();
      client.drain();
    } else if (state === "active") {
      if (left && Date.now() - left > NEW_SESSION_AFTER) session = sessions ? client.startSession() : undefined;
      else if (left) session?.resume();
      left = 0;
      client.transport?.wake();
    }
  });
  return () => sub.remove();
}

/** A release bundle has a path of its own on every device, and its iOS name
 * hides that it is one. Every frame gets the name to upload maps under:
 * index.ios.bundle or index.android.bundle. */
export function frame(f: Frame): Frame {
  const name = f.filename ?? "";
  if (!f.lineno || /^https?:/.test(name) || !/bundle|\.hbc/.test(name)) return f;
  return { ...f, filename: `app:///index.${Platform.OS}.bundle` };
}

export function contexts(): Record<string, Data> {
  const c = (Platform.constants ?? {}) as Record<string, unknown>;
  const { width, height, scale } = Dimensions.get("screen");
  const ios = Platform.OS === "ios";
  const version = c.reactNativeVersion as { major: number; minor: number; patch: number } | undefined;
  return {
    os: { name: ios ? "iOS" : "Android", version: String(ios ? (c.osVersion ?? Platform.Version) : (c.Release ?? Platform.Version)) },
    device: {
      ...(ios
        ? { family: c.interfaceIdiom === "pad" ? "iPad" : "iPhone", manufacturer: "Apple" }
        : { model: c.Model, manufacturer: c.Manufacturer, brand: c.Brand }),
      device_type: ("isPad" in Platform && Platform.isPad) || Math.min(width, height) >= 600 ? "tablet" : "mobile",
      screen_width_pixels: Math.round(width * scale), screen_height_pixels: Math.round(height * scale),
    },
    runtime: { name: rn.HermesInternal ? "hermes" : "jsc" },
    ...(version ? { react_native: { version: `${version.major}.${version.minor}.${version.patch}` } } : {}),
  };
}
