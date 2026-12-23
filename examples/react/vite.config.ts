import { defineConfig } from "vite";

// "hidden": writes the maps without pointing browsers to them.
export default defineConfig({ build: { sourcemap: "hidden" }, esbuild: { jsx: "automatic" } });
