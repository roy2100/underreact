import { defineConfig } from "vite";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "underreact/x/icon": path.join(root, "x/icon/lucide.ts"),
      "underreact/x/ui/portal": path.join(root, "x/ui/portal.ts"),
      "underreact/x/ui/dialog": path.join(root, "x/ui/dialog.ts"),
      "underreact/x/ui/tabs": path.join(root, "x/ui/tabs.ts"),
      "underreact/x/ui/select": path.join(root, "x/ui/select.ts"),
      "underreact/x/ui/popover": path.join(root, "x/ui/popover.ts"),
      "underreact/jsx-dev-runtime": path.join(root, "src/jsx-dev-runtime.ts"),
      "underreact/jsx-runtime": path.join(root, "src/jsx-runtime.ts"),
      "underreact": path.join(root, "src/index.ts"),
    },
  },
});
