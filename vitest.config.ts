import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    css: {
      include: [/src\/style\.css/],
    },
    exclude: ["node_modules", "dist", ".idea", ".git", ".cache", "test/e2e/**", "test/e2e-dynamic/**"],
  },
});
