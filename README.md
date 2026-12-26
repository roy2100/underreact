# underreact

Go-style, zero-magic, zero-VDOM TSX frontend framework for Wails / Tauri desktop apps and lightweight web tools.

- **Zero runtime dependencies** & **zero custom compiler plugins** (standard TypeScript `jsx: "react-jsx"`, `jsxImportSource: "underreact"`).
- **Explicit `ctx: Context`** instead of implicit global owners or hooks (`ctx.defer`, `ctx.signal`, `ctx.watch`, `ctx.resource`).
- **Explicit `Signal<T>`** instead of `Proxy` magic (`signal`, `computed`, `batch`, glitch-free Push-Pull dependency tracking).
- **Source-distributed** directly as TypeScript (`exports` point to `./src/*.ts`); **~4.88 KB** minified + gzipped core.

## Install

### Option A: Vendor directly (recommended for Wails / Tauri)

Copy `src/` into your project's `src/vendor/underreact/` and configure aliases in `tsconfig.json` and `vite.config.ts` (see [AGENTS.md](./AGENTS.md)).

### Option B: Install directly from GitHub

```bash
pnpm add github:roy2100/underreact#v0.1.0
```

Configure `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "underreact"
  }
}
```

If Vite pre-bundling complains, exclude `underreact` in `vite.config.ts`:

```ts
export default defineConfig({
  optimizeDeps: {
    exclude: ["underreact"],
  },
});
```

## Quick Example

```tsx
import { mount, signal, type Context } from "underreact";

function Counter(_props: Record<string, never>, ctx: Context) {
  const count = signal(0);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "r") count.set(0);
  };
  window.addEventListener("keydown", onKeyDown);
  ctx.defer(() => window.removeEventListener("keydown", onKeyDown));

  return (
    <div>
      <span>{count}</span>
      <span> (doubled: {() => count.get() * 2})</span>
      <button onClick={() => count.update((n) => n + 1)}>+1</button>
    </div>
  );
}

mount(document.getElementById("app")!, Counter);
```

## Development & Verification

```bash
pnpm install
pnpm run typecheck          # tsc --noEmit
pnpm test                   # vitest run
pnpm run check:jsx          # static check for bare .get() in JSX
npx vite examples/desktop-demo
node examples/desktop-demo/e2e.mjs
```

See [AGENTS.md](./AGENTS.md) for the concise API reference and anti-patterns guide.
