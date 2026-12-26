# Plan: `underreact` MVP

## Goal
Build `underreact`, a zero-runtime-dependency, zero-custom-compiler, source-distributed Go-style TSX frontend framework tailored for Wails / Tauri desktop apps and lightweight web tools.

## Key Design Decisions & Trade-offs
- **Explicit Context (`ctx: Context`) over Implicit Owner**: Components accept `(props, ctx)` and receive a derived `Context` at mount/branch time. No global `currentComponent` or `onCleanup` stack; `ctx` survives `async/await`, timers, and event callbacks without losing lifecycle ownership.
- **Explicit Signals over Proxy**: `signal`, `computed` (lazy + dirty-checked, glitch-free diamond propagation), and `batch` use synchronous internal `track()` for read subscriptions only.
- **Lazy JSX Descriptor Tree**: Because TypeScript's `react-jsx` transform evaluates `<Child />` eagerly in parent scope *before* passing it to a parent or `mount()`, `jsx()` / `jsxs()` return lightweight descriptor objects (or thunks/vnodes) that are materialized into real DOM nodes with an explicit `parentCtx` when mounted. This guarantees every component receives its true parent-derived `ctx` without any global implicit owner stack.
- **Zero Build Output**: `package.json` `exports` point directly to `./src/*.ts`; consumers compile via Vite / esbuild.

## Phases
1. **Phase 1 — Reactive Core (`src/signal.ts`)**: `signal`, `computed`, `batch`, internal `track` / `subscribe`. Unit tests for diamond glitch freedom, `peek()`, and clean unsubscription.
2. **Phase 2 — Explicit Context (`src/context.ts`)**: `createRootContext`, `derive`, LIFO `defer` (error-isolated), `AbortSignal`, `watch`, `resource` (race-safe auto-abort).
3. **Phase 3 — TSX Runtime, DOM & `<For>` (`src/dom.ts`, `src/jsx-runtime.ts`, `src/jsx-dev-runtime.ts`, `src/for.ts`, `src/index.ts`)**: Strict TS `JSX` namespace supporting `(props, ctx)` components, SVG namespace propagation, cursor-safe inputs, Comment-anchored dynamic branches with old-branch `dispose()`, and keyed `<For>`.
4. **Phase 4 — Router, Guardrails & Docs (`src/router.ts`, `scripts/check-underreact.ts`, `AGENTS.md`)**: Hash/Memory router, TS Compiler API check for bare `.get()` in JSX expressions, `<100`-line `AGENTS.md`.
5. **Phase 5 — Desktop Demo & Verification (`examples/desktop-demo/`)**: Notes/tasks desktop tool with sidebar routing, SVG icons, debounced `ctx.resource` search, keyed CRUD list, and Esc-closable modal; verify `vite dev`, `vite build` (<5 KB gzipped core), and Playwright E2E.

## Risks
- **TypeScript JSX `(props, ctx)` typing**: TypeScript checks `JSX.ElementType` / SFC call signatures with 1 argument (`props`) by default; `ctx?: Context` vs required `ctx: Context` in JSX component typing needs careful verification in `tsc --noEmit` without `as any`.
- **Glitch-free `computed` + `watch`**: Diamond graphs (`A -> B, C -> D`) require topological/dirty-state propagation (e.g., `CLEAN` / `CHECK` / `DIRTY` states) so downstream effects/computeds never observe stale intermediate values.

## Outcome
- **Shipped**:
  - `src/signal.ts`: Glitch-free Push-Pull `signal`, `computed`, `batch`, `isSignal`, internal `effect`/`untrack` with automatic unwatched source release (zero memory leaks).
  - `src/context.ts`: Explicit `Context` with `createRootContext`, `derive`, LIFO error-isolated `defer`, `AbortSignal` cascade, `watch`, and race-safe `resource`.
  - `src/dom.ts`, `src/jsx-runtime.ts`, `src/jsx-dev-runtime.ts`, `src/for.ts`, `src/router.ts`, `src/index.ts`: Zero-VDOM lazy-descriptor TSX runtime passing `ctx` explicitly to `(props, ctx)` components, SVG namespace propagation, cursor-safe inputs, Comment-anchored branch switching with prior-branch disposal, keyed `<For>`, and Hash/Memory `<Router>`.
  - `scripts/check-underreact.ts` (92 lines) and `AGENTS.md` (67 lines).
  - `examples/desktop-demo/` + `e2e.mjs`: UnderNotes desktop app verified in both `vite dev` and `vite build`.
- **Deviations**:
  - TypeScript 7.1.2 (`tsgo`) ships without the legacy JS Compiler API (`ts.createSourceFile`), so `scripts/check-underreact.ts` uses a zero-dependency lexical TSX scanner (<100 lines) instead.
- **Metrics**:
  - Core runtime bundle (`src/index.ts` + `src/jsx-runtime.ts`): **4.88 KB gzip** (under 5 KB target).
  - Unit & integration tests: 22/22 passing; Playwright E2E against `vite dev`: passing with 0 console/page errors.
- **Follow-up Ideas**:
  - Add `<ErrorBoundary>`-style explicit error wrapper component if desktop apps need per-panel crash isolation.
  - Add `pnpm` workspace script `test:e2e` and optional GitHub Actions CI workflow.

