import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "underreact/jsx-dev-runtime": path.resolve(import.meta.dirname, "src/jsx-dev-runtime.ts"),
      "underreact/jsx-runtime": path.resolve(import.meta.dirname, "src/jsx-runtime.ts"),
      "underreact": path.resolve(import.meta.dirname, "src/index.ts"),
    },
  },
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});
