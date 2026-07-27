import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

function emitManifest(): Plugin {
  return {
    name: "emit-extension-manifest",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "manifest.json",
        source: readFileSync(resolve(import.meta.dirname, "manifest.json"), "utf8"),
      });
    },
  };
}

export default defineConfig({
  plugins: [emitManifest()],
  build: {
    emptyOutDir: true,
    lib: {
      entry: resolve(import.meta.dirname, "src/content.ts"),
      name: "SendGuard",
      formats: ["iife"],
      fileName: () => "content.js",
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["tests/**/*.test.ts"],
    restoreMocks: true,
  },
});
