# Framework Comparison: underreact vs. React, Vue 3, and SolidJS

This document compares `underreact` against React 18, Vue 3, and SolidJS across architecture, source footprint, real-world desktop benchmark numbers, and practical trade-offs.

---

## 1. High-Level Matrix

| Dimension | React 18 | Vue 3 (precompiled SFC) | SolidJS | `underreact` |
| --- | --- | --- | --- | --- |
| **Production runtime (gzip)** | ~46 KB (`react` + `react-dom` + `scheduler`) | ~18–22 KB (`runtime-dom` + `runtime-core` + `reactivity`) | ~7–8 KB (`solid-js` + `solid-js/web`) | **~4–5 KB** |
| **Core source scale** | ~34,630 lines (dev bundle, ~1,150 KB) | ~20,000–30,000 lines | ~4,000–6,000 lines | **2,155 lines** (9 TS files, 56.5 KB incl. types) |
| **Rendering model** | Fiber double-buffered VDOM diff | Compiler-optimized VDOM (PatchFlags / Block Tree)* | No VDOM; compiled `<template>` + `cloneNode` + fine-grained bindings | No VDOM; runtime `document.createElement` + fine-grained bindings |
| **Reactivity** | None built-in (whole-component re-render) | ES `Proxy` (`reactive` / `ref`) | Fine-grained `Signal` (`createSignal` / `createMemo`) | Fine-grained `Signal` (`signal` / `computed`, no `Proxy`) |
| **Custom compiler plugin** | Standard JSX transform only | **Required** (`@vue/compiler-sfc`) | **Required** (`babel-preset-solid`) | **None** (standard TypeScript `jsx: "react-jsx"`) |
| **Lifecycle & cleanup** | Hook linked lists (call-order rules) + `useEffect` deps | Implicit active instance (`onUnmounted` / `effectScope`) | Implicit global Owner stack (`onCleanup` / `runWithOwner`) | **Explicit `ctx: Context`** (tree-scoped `AbortSignal` + `ctx.defer`) |
| **Authoring style** | Implicit re-render JSX (closure staleness caveats) | Template DSL (most concise) | Standard JSX (compiler extracts reactive thunks) | Explicit reactive thunks (`{() => ...}`) & `ReadonlySignal<T>` props |
| **Ecosystem & SSR** | Largest ecosystem, SSR, concurrent scheduling | Mature ecosystem, SSR, Vapor Mode in progress | Growing ecosystem, SolidStart / SSR | No ecosystem, no SSR (focused on desktop & lightweight web tools) |

> *Vue 3.6's Vapor Mode removes the VDOM in favor of compiler-generated fine-grained bindings, while still relying on the SFC compiler.

---

## 2. Source Breakdown: `underreact` vs. React 18

### `underreact` (`src/*.ts`, 2,155 lines total)

| File | Lines | Size | Responsibility |
| --- | ---: | ---: | --- |
| `dom.ts` | 571 | 14.2 KB | JSX-to-DOM materialization, reactive attrs/styles, native events, SVG namespace |
| `signal.ts` | 446 | 10.0 KB | Glitch-free push-pull dependency graph (`clean`/`check`/`dirty`), `batch`, `untrack`, cycle guard |
| `context.ts` | 359 | 8.8 KB | Tree-scoped `Context`, cascading `AbortSignal`, `defer`, `onMount`, `watch`, `resource` |
| `jsx-runtime.ts` | 280 | 10.2 KB | Automatic JSX factory + complete DOM TypeScript definitions |
| `for.ts` | 211 | 5.7 KB | Keyed `<For>` list reconciler using `Comment` anchor nodes |
| `router.ts` | 135 | 3.9 KB | Hash/path client router |
| `error-boundary.ts` | 117 | 3.0 KB | Subtree error boundary wired into `Context` |
| `index.ts` | 35 | 0.6 KB | Public exports |
| `jsx-dev-runtime.ts` | 1 | 0.1 KB | Dev JSX alias |
| **Total** | **2,155** | **56.5 KB** | **Full readable runtime, zero dependencies** |

### Why React 18 is ~16× larger (~34,630 lines dev / ~140.3 KB min)

Only a small fraction of React's codebase updates DOM nodes. Most of it pays for **implicit re-rendering** and **general-purpose platform abstraction**:
- Fiber double-buffered trees (`current` / `workInProgress`) and priority Lanes (31-bit bitmasks)
- `scheduler` time-slicing and interruptible concurrent rendering
- `SyntheticEvent` root delegation and cross-browser event plugins
- Host-agnostic `react-reconciler`, SSR streaming, Hydration, StrictMode, and dev warnings

`underreact` drops all of those layers and asks the caller to mark reactive boundaries explicitly (`{() => ...}`, `Signal`, `ctx`), shrinking the runtime by ~16× in source lines and ~10× in production bundle size.

---

## 3. Deep Dive: `underreact` vs. SolidJS

`underreact` is closest in spirit to SolidJS—essentially **"Solid without a custom compiler plugin, replacing implicit Owners with Go-style explicit `Context`."**

### Where SolidJS wins
1. **Cleaner JSX**: `babel-preset-solid` transforms plain `<div>{count()}</div>` into fine-grained reactive insertions automatically, avoiding manual `{() => count.get()}` wrappers.
2. **Peak DOM creation throughput**: Solid compiles static subtrees into `<template>` strings cloned via `cloneNode(true)`, outperforming per-node `document.createElement` on very large initial mounts.
3. **Broader feature set**: Built-in SSR/Hydration, Suspense, Transitions, and Stores.

### Where `underreact` wins
1. **Zero compiler magic**: Works with plain `tsc` (`jsx: "react-jsx"`). There is no Babel transform that can silently fail to track an expression; the code you read and jump to in your IDE is the exact code that runs.
2. **Explicit `ctx: Context` over implicit global Owner**: Solid's `onCleanup` / `createEffect` rely on a synchronous global owner stack, which breaks across `async`/`await` or `setTimeout` boundaries unless wrapped in `runWithOwner`. `underreact` passes `ctx` explicitly like Go's `context.Context` and ships a built-in `ctx.signal` (`AbortSignal`), so async cancellation and cleanup are leak-free by construction.
3. **Half the size and vendor-friendly**: 2,155 lines of plain TypeScript with zero transitive dependencies.

---

## 4. Deep Dive: `underreact` vs. Vue 3

### Where Vue 3 wins
1. **Ergonomics & ecosystem**: SFC templates, `v-model`, scoped CSS, transitions, and a rich component library ecosystem make large web apps faster to build.
2. **Low-ceremony reactivity**: Proxy-based `reactive` / `ref` avoids explicit function closures in templates.

### Where `underreact` wins
1. **No Proxy, no VDOM, no SFC compiler**: ~1/4 of Vue 3's runtime footprint (~4–5 KB vs. ~18–22 KB gzip), with none of Proxy's hidden behaviors (destructuring loss of reactivity, `toRaw`, deep proxy wrapping).
2. **1:1 TypeScript transparency**: No template DSL or compiler macros (`defineProps`, `defineModel`). Both humans and coding agents can audit every runtime behavior with standard TypeScript tooling.

---

## 5. Real-World Migration Benchmark (`GitNap`)

Measured on [GitNap](https://github.com/roy2100/gitnap) comparing **React 18 (`57feba6`)** vs. **`underreact` (`9cf5b33`)** on the **exact same Swift MacWebShell + Go core** architecture (macOS, 3 interleaved cold-start trials, median reported):

### Build & Bundle Size

| Metric | React 18 (`57feba6`) | `underreact` (`9cf5b33`) | Delta |
| --- | ---: | ---: | ---: |
| Frontend build time (`pnpm build`) | 3,487.2 ms | 2,972.2 ms | **-515.0 ms (-14.8%)** |
| Entry JS (raw) | 277.6 KB | 150.4 KB | **-127.2 KB (-45.8%)** |
| Entry JS (gzip) | 82.2 KB | 41.5 KB | **-40.7 KB (-49.5%)** |
| Initial load HTML+JS+CSS (raw) | 325.7 KB | 198.8 KB | **-127.0 KB (-39.0%)** |
| Initial load HTML+JS+CSS (gzip) | 90.8 KB | 50.2 KB | **-40.7 KB (-44.8%)** |
| Runtime dependencies (`package.json`) | 5 | 2 | **-3 (-60.0%)** |

### Cold Startup & Memory (`footprint` Physical Memory, Median of 3 Runs)

| Metric | React 18 (`57feba6`) | `underreact` (`9cf5b33`) | Delta |
| --- | ---: | ---: | ---: |
| `gitnap-core` listening | 183.6 ms | 184.7 ms | +1.1 ms (+0.6%) |
| `WebKit.WebContent` spawned | 183.6 ms | 184.7 ms | +1.1 ms (+0.6%) |
| Initial render settled (CPU idle) | 825.8 ms | 709.3 ms | **-116.5 ms (-14.1%)** |
| `WebKit.WebContent` physical footprint | 73.0 MB | 70.0 MB | **-3.0 MB (-4.1%)** |
| Total app physical footprint (5 procs) | 124.5 MB | 122.6 MB | -1.9 MB (-1.5%) |
| Total app RSS | 265.5 MB | 262.6 MB | -2.9 MB (-1.1%) |

### Application Code Size Impact (`frontend/src` in `GitNap`)

| Category | React 18 (`57feba6`) | `underreact` (`9cf5b33`) | Delta |
| --- | ---: | ---: | ---: |
| App business code (`TS/TSX`) | 7,267 lines | 8,565 lines | +1,298 (+17.9%)* |
| Styles (`CSS`) | 3,170 lines | 3,189 lines | +19 (+0.6%) |
| Vendored framework (`vendor/underreact`) | 0 lines | 2,155 lines | +2,155 |

> *Excluding two new thin adapters written to drop third-party React packages (`Icons.tsx` 68 lines replacing `lucide-react`, `virtualizer.ts` 124 lines replacing `@tanstack/react-virtual`), pure component code grew by **+1,106 lines (+15.2%)** due to explicit reactive closures and `ReadonlySignal<T>` prop types.

---

## 6. When to Choose What

- **Choose React or Vue 3** when you need a broad third-party UI ecosystem, SSR/SEO, or standard team onboarding on large web apps.
- **Choose SolidJS** when you want fine-grained Signal performance with minimal JSX boilerplate and are happy with a dedicated Babel/Vite compiler plugin.
- **Choose `underreact`** when you are building a **Wails / Tauri / MacWebShell desktop app or focused web tool** and value:
  - zero build-plugin magic and zero runtime dependencies,
  - a ~2,000-line TypeScript runtime you can vendor and audit end-to-end,
  - explicit Go-style `Context` + `AbortSignal` resource lifetimes, and
  - a ~50% smaller entry JS bundle with predictable, glitch-free DOM updates.
