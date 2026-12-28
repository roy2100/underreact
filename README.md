# underreact

Go-style, zero-magic, zero-VDOM TSX frontend framework for client-side apps — Wails / Tauri desktop apps, PWAs, and local-first web tools.

- **Zero runtime dependencies** & **zero custom compiler plugins** (standard TypeScript `jsx: "react-jsx"`, `jsxImportSource: "underreact"`).
- **Explicit `ctx: Context`** instead of implicit global owners or hooks (`ctx.defer`, `ctx.onMount`, `ctx.signal`, `ctx.watch`, `ctx.resource`).
- **Explicit `Signal<T>`** instead of `Proxy` magic (`signal`, `computed`, `batch`, glitch-free Push-Pull dependency tracking).
- **Complete app primitives**: keyed `<For>` (with reactive item signals), `<ErrorBoundary>`, `createRouter()` / `<Router>`, SVG namespace support, and cursor-safe inputs.
- **TS-source-only & never published to npm** (`"private": true`): eliminates npm supply-chain poisoning and opaque prebuilt bundles — vendor `src/` directly or pin a GitHub tag; **~5 KB** minified + gzipped core.

## Install

`underreact` is **TS-source-only** and is **intentionally not published to npm** to avoid registry supply-chain risk. Consume the readable TypeScript source directly:

### Option A: Vendor directly (recommended for Wails / Tauri & self-contained apps)

Copy `src/` into your project's `src/vendor/underreact/` (and optionally `x/` into `src/vendor/underreact/x/` and `scripts/check-underreact.ts` into `scripts/`). Both `src/` and `x/` include their own self-contained `AGENTS.md` guides. Configure aliases in `tsconfig.json` and `vite.config.ts` (see [AGENTS.md](./AGENTS.md)).

### Option B: Pin directly from GitHub (git tag / commit SHA)

```bash
pnpm add github:roy2100/underreact#v1.3.1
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

## Official Extensions (`x/`)

Zero-dependency opt-in modules modeled after Go's `x/` packages — import via subpath exports or vendor individual files:

- **`underreact/x/context`**: `createContextKey`, `provide`, `inject`, `injectOptional`, and `fromExternal` (external store bridge).
- **`underreact/x/testing`**: zero-dependency `render`, `renderHook`, and `cleanup` test harness.
- **`underreact/x/icon`**: `<Icon />` structural adapter compatible with `lucide` icon exports.
- **`underreact/x/ui/portal`**: `Portal`, `bindPortal`, reference-counted `lockBodyScroll()`, and LIFO `pushEscapeHandler()`.
- **`underreact/x/ui/dialog`**: `Dialog`, `AlertDialog`, and promise-based `createConfirm<T>()`.
- **`underreact/x/ui/tabs`**: `Tabs` with roving focus and keyboard navigation.
- **`underreact/x/ui/select`**: `Select` with viewport-aware flip positioning and keyboard navigation.
- **`underreact/x/ui/popover`**: `Popover` with controlled/uncontrolled state, viewport-aware flip & align positioning, outside-click dismissal, and LIFO Escape.

## Why underreact vs. React

### Framework Footprint & Architecture

| Aspect | React 18 (`react` + `react-dom` + `scheduler`) | `underreact` (`src/*.ts`) |
| --- | --- | --- |
| Source / unminified size | ~34,630 lines (~1,150 KB dev bundle) | **~2,260 lines** runtime across 9 TS files (+1,290 lines zero-runtime JSX DOM/SVG types) |
| Production runtime | ~140.3 KB min (~46.1 KB gzip) | **~13–15 KB min (~4–5 KB gzip)** |
| Component execution | Re-runs component function on every update + Fiber double-buffered VDOM diff | **Runs once** (setup semantics); signals update targeted DOM nodes/attrs directly |
| Scheduling & reactivity | 31-bit Lanes scheduler + concurrent time-slicing | Push-pull dependency graph (`clean`/`check`/`dirty`) + synchronous `batch()` |
| Lifecycle & effects | Hook linked lists (call-order rules) + `useEffect` dependency arrays | Explicit tree-scoped `ctx: Context` with cascading `AbortSignal`, `defer()`, `watch()`, `resource()` |
| Events & lists | SyntheticEvent delegation + Fiber reconciler | Native `addEventListener` + comment-anchored keyed `<For>` |

Because the entire runtime is ~2,260 lines of readable TypeScript with zero hidden compiler transforms (with JSX DOM/SVG type declarations cleanly separated in `src/jsx-types.ts`), you can vendor, audit, and debug every line in minutes.

### Real-World Benchmark (`GitNap` macOS Desktop App)

Measured on [GitNap](https://github.com/roy2100/gitnap) before (`57feba6`, React 18) vs. after (`9cf5b33`, `underreact`) on the **same Swift MacWebShell + Go core** architecture (3 interleaved cold-start runs on macOS, median reported):

| Metric | React 18 | underreact | Delta |
| --- | ---: | ---: | ---: |
| Entry JS (raw / gzip) | 277.6 KB / 82.2 KB | 150.4 KB / 41.5 KB | **-45.8% / -49.5%** |
| Initial load HTML+JS+CSS (raw / gzip) | 325.7 KB / 90.8 KB | 198.8 KB / 50.2 KB | **-39.0% / -44.8%** |
| Frontend build time (`pnpm build`) | 3,487 ms | 2,972 ms | **-14.8%** |
| Cold-start initial render settled | 825.8 ms | 709.3 ms | **-14.1%** |
| `WebKit.WebContent` physical footprint | 73.0 MB | 70.0 MB | **-3.0 MB (-4.1%)** |
| Total app physical footprint (5 procs) | 124.5 MB | 122.6 MB | -1.9 MB (-1.5%) |
| Runtime dependencies (`package.json`) | 5 | 2 | **-60.0%** |

### Honest Trade-offs

- **~15% more verbose app code**: In `GitNap`, pure component TS/TSX grew by ~15% (+1,106 lines excluding thin icon/virtualizer adapters) because reactive boundaries (`{() => ...}`, `ReadonlySignal<T>` props, `ctx.watch`) are explicit rather than implicit re-renders.
- **Modest idle memory delta in WebView apps**: In a macOS `WKWebView` app, ~90 MB of baseline footprint comes from WebKit itself and ~25 MB from the native shell; React's idle runtime is only a few MB. `underreact`'s runtime advantage shows up more in bundle parse time and avoiding VDOM/Fiber allocations during frequent updates.
- **Focused scope (client-side apps only)**: No SSR/hydration (not for SEO/content sites), no concurrent time-slicing, and no React component ecosystem. Choose `underreact` for desktop WebViews, PWAs, and local-first tools when auditability, tiny bundles, explicit resource lifetimes, and zero-magic debugging matter more than ecosystem breadth.

For a deeper architectural comparison against **React 18, Vue 3, and SolidJS** (including per-file source breakdown and full `GitNap` benchmark data), see [docs/framework-comparison.md](./docs/framework-comparison.md).

## Development & Verification

```bash
pnpm install
pnpm run typecheck          # tsc --noEmit (core + examples + site)
pnpm test                   # vitest run
pnpm run test:coverage      # vitest run --coverage (v8 thresholds enforced in CI)
pnpm run check:jsx          # AST check for bare .get() in JSX
pnpm run test:e2e           # Playwright E2E against vite dev
pnpm run verify             # run all checks above
npx vite examples/desktop-demo
```

The [adversarial runtime audit](./docs/adversarial-runtime-audit.md) documents 24 fixed defects, with reproduction steps and links to the Vitest and Playwright regressions.

### Zero-Dependency Bun Example

Want zero `node_modules` for dev, typecheck, test, and production builds? See [examples/bun-minimal](./examples/bun-minimal):

```bash
cd examples/bun-minimal
bun run dev                 # native Bun HTML dev server + HMR
bun run verify              # bun check + bun test + bun build
```

See [VISION.md](./VISION.md) for the project's mission, values, and non-goals, and [AGENTS.md](./AGENTS.md) for the concise API reference and anti-patterns guide.
