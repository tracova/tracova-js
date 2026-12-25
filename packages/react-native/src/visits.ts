import { Visits, type Client, type Data, type VisitorStore } from "@tracova/core";
import { AppState } from "react-native";
import { contexts, type Storage } from "./native";

const KEY = "tracova.visitor";

/** Counts the screens setRoute names, and what track() is told. */
export function visits(client: Client, analytics: { waitForConsent?: boolean } | true, storage: Storage | undefined): () => void {
  if (!storage) client.log("analytics without storage: every start of the app counts as a new visitor");
  const { store, ready } = visitorStore(client, storage);
  const device = about();
  const v = new Visits(client, {
    store, ready, about: () => device, alwaysInUse: true, hidden: AppState.currentState === "background",
    waitForConsent: analytics !== true && analytics.waitForConsent === true,
  });
  client.visits = v;
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "background") v.hide();
    else if (state === "active") v.show();
  });
  return () => {
    v.leave();
    sub.remove();
  };
}

/** The storage answers later, a visit asks now: a copy is kept here. */
function visitorStore(client: Client, storage: Storage | undefined): { store: VisitorStore; ready: Promise<void> } {
  let copy: string | null | undefined; // undefined: not read yet
  const failed = (err: unknown) => client.log("the visitor's id is not kept", err);
  // In order: a deletion must not be overtaken by an older write.
  let last: Promise<void> = Promise.resolve();
  const then = (f: () => Promise<void> | undefined) => void (last = last.then(f).catch(failed));
  const ready = Promise.resolve().then(() => storage?.getItem(KEY)).then((v) => void (copy ??= v ?? null), failed);
  return {
    ready,
    store: {
      read: () => copy ?? null,
      write(value) {
        copy = value;
        then(() => storage?.setItem(KEY, value));
      },
      remove() {
        copy = "";
        then(() => (storage?.removeItem ? storage.removeItem(KEY) : storage?.setItem(KEY, "")));
      },
    },
  };
}

function about(): Data {
  const { os, device } = contexts() as { os: Data; device: Data };
  let culture: Data = {};
  try {
    const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
    culture = { language: locale, timezone: timeZone };
  } catch {
    // an old JavaScript engine
  }
  return {
    ...culture, os_name: os.name, os_version: os.version, device_type: device.device_type, device_model: device.model ?? device.family,
    screen_width: device.screen_width_pixels, screen_height: device.screen_height_pixels,
  };
}
