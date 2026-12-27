import { defineConfig } from "vite";
import path from "node:path";

const underreactSrc = path.resolve(import.meta.dirname, "../../src");
const underreactX = path.resolve(import.meta.dirname, "../../x");

export default defineConfig({
  resolve: {
    alias: {
      "underreact/x/ui/portal": path.join(underreactX, "ui/portal.ts"),
      "underreact/jsx-dev-runtime": path.join(underreactSrc, "jsx-dev-runtime.ts"),
      "underreact/jsx-runtime": path.join(underreactSrc, "jsx-runtime.ts"),
      "underreact": path.join(underreactSrc, "index.ts"),
    },
  },
});
