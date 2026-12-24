import { defineConfig } from "vite";

// "hidden": writes the maps without pointing browsers to them.
// The header lets the page be profiled; send it from your own server, too.
export default defineConfig({
  build: { sourcemap: "hidden" }, esbuild: { jsx: "automatic" }, preview: { headers: { "Document-Policy": "js-profiling" } },
});
