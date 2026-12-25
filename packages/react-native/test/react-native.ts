// Stands in for react-native, whose sources need Metro.
type Listener = (state: string) => void;
export const listeners = new Set<Listener>();
export const AppState = {
  currentState: "active",
  addEventListener(_: "change", l: Listener) {
    listeners.add(l);
    return { remove: () => void listeners.delete(l) };
  },
};
export const Dimensions = { get: () => ({ width: 400, height: 800, scale: 2 }) };
export const Platform = {
  OS: "android", Version: 34,
  constants: { Release: "14", Model: "Pixel 8", Manufacturer: "Google", Brand: "google", reactNativeVersion: { major: 0, minor: 80, patch: 1 } },
};
