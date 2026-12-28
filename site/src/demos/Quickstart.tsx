import { signal, type Context } from "underreact";
import { Icon } from "underreact/x/icon";
import { Tabs } from "underreact/x/ui/tabs";
import { CheckIcon, CopyIcon } from "../icons";

type InstallMode = "vendor-vite" | "vendor-bun" | "github";

const INSTALL_TABS = [
  { value: "vendor-vite" as const, label: "Vendor (Vite)" },
  { value: "vendor-bun" as const, label: "Vendor (Bun)" },
  { value: "github" as const, label: "GitHub package" },
];

const SNIPPETS: Record<InstallMode, { filename: string; code: string }> = {
  "vendor-vite": {
    filename: "vite.config.ts",
    code: `// Copy underreact/src/ (and optional x/) into src/vendor/underreact/
resolve: {
  alias: {
    "underreact/x/icon": path.resolve(import.meta.dirname, "src/vendor/underreact/x/icon/lucide.ts"),
    "underreact/x/ui/dialog": path.resolve(import.meta.dirname, "src/vendor/underreact/x/ui/dialog.ts"),
    "underreact/x/ui/popover": path.resolve(import.meta.dirname, "src/vendor/underreact/x/ui/popover.ts"),
    "underreact/jsx-dev-runtime": path.resolve(import.meta.dirname, "src/vendor/underreact/jsx-dev-runtime.ts"),
    "underreact/jsx-runtime": path.resolve(import.meta.dirname, "src/vendor/underreact/jsx-runtime.ts"),
    "underreact": path.resolve(import.meta.dirname, "src/vendor/underreact/index.ts"),
  },
}`,
  },
  "vendor-bun": {
    filename: "tsconfig.json (read directly by Bun.build)",
    code: `{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "underreact",
    "paths": {
      "underreact/x/icon": ["./src/vendor/underreact/x/icon/lucide.ts"],
      "underreact/x/ui/dialog": ["./src/vendor/underreact/x/ui/dialog.ts"],
      "underreact/x/ui/popover": ["./src/vendor/underreact/x/ui/popover.ts"],
      "underreact/jsx-runtime": ["./src/vendor/underreact/jsx-runtime.ts"],
      "underreact/jsx-dev-runtime": ["./src/vendor/underreact/jsx-dev-runtime.ts"],
      "underreact": ["./src/vendor/underreact/index.ts"]
    }
  }
}`,
  },
  github: {
    filename: "shell + tsconfig.json",
    code: `pnpm add github:roy2100/underreact#v1.3.0

// tsconfig.json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "underreact"
  }
}`,
  },
};

export function Quickstart(_props: Record<string, never>, ctx: Context) {
  const mode = signal<InstallMode>("vendor-vite");
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  ctx.defer(() => {
    if (timer !== null) clearTimeout(timer);
  });

  const copyCurrent = async () => {
    const text = SNIPPETS[mode.get()].code;
    try {
      await navigator.clipboard.writeText(text);
      copied.set(true);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => copied.set(false), 1600);
    } catch {
      // Clipboard unavailable in non-secure context
    }
  };

  return (
    <div>
      <div style={{ marginBottom: "14px" }}>
        <Tabs
          value={mode}
          onValueChange={(v) => {
            mode.set(v);
            copied.set(false);
          }}
          options={INSTALL_TABS}
          class="tabs-list"
          tabClass="tabs-item"
          aria-label="Installation method"
        />
      </div>

      <div class="code-box">
        <div class="code-head">
          <span>{() => SNIPPETS[mode.get()].filename}</span>
          <button type="button" class="code-copy" onClick={copyCurrent}>
            <Icon icon={() => (copied.get() ? CheckIcon : CopyIcon)} size={13} />
            <span>{() => (copied.get() ? "Copied" : "Copy")}</span>
          </button>
        </div>
        <pre class="code-pre">
          <code>{() => SNIPPETS[mode.get()].code}</code>
        </pre>
      </div>
    </div>
  );
}
