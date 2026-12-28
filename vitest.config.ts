import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "underreact/x/ui/portal": path.resolve(import.meta.dirname, "x/ui/portal.ts"),
      "underreact/x/ui/dialog": path.resolve(import.meta.dirname, "x/ui/dialog.ts"),
      "underreact/x/ui/tabs": path.resolve(import.meta.dirname, "x/ui/tabs.ts"),
      "underreact/x/ui/select": path.resolve(import.meta.dirname, "x/ui/select.ts"),
      "underreact/x/ui/popover": path.resolve(import.meta.dirname, "x/ui/popover.ts"),
      "underreact/x/icon": path.resolve(import.meta.dirname, "x/icon/lucide.ts"),
      "underreact/x/context": path.resolve(import.meta.dirname, "x/context.ts"),
      "underreact/x/testing": path.resolve(import.meta.dirname, "x/testing.ts"),
      "underreact/jsx-dev-runtime": path.resolve(import.meta.dirname, "src/jsx-dev-runtime.ts"),
      "underreact/jsx-runtime": path.resolve(import.meta.dirname, "src/jsx-runtime.ts"),
      "underreact": path.resolve(import.meta.dirname, "src/index.ts"),
    },
  },
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.{ts,tsx}", "x/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}", "x/**/*.{ts,tsx}"],
      exclude: [
        "**/*.test.{ts,tsx}",
        "src/index.ts",
        "src/jsx-dev-runtime.ts",
        "src/jsx-types.ts",
      ],
      thresholds: {
        lines: 90,
        functions: 85,
        branches: 80,
        statements: 90,
      },
    },
  },
});
