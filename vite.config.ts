import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        model: resolve(__dirname, "src/model.ts"),
        layout: resolve(__dirname, "src/layout.ts"),
        renderer: resolve(__dirname, "src/renderer.ts"),
      },
      formats: ["es"],
    },
    rollupOptions: {
      external: ["html-to-image"],
    },
    sourcemap: true,
  },
});
