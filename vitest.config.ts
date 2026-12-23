import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url).href);

export default defineConfig({
  resolve: {
    alias: {
      "@tracova/core": at("./packages/core/src/index.ts"),
      "react-native": at("./packages/react-native/test/react-native.ts"),
    },
  },
  test: { include: ["packages/*/test/**/*.test.{ts,tsx}"], restoreMocks: true },
});
