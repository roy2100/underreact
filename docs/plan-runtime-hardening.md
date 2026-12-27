# Plan: Runtime Hardening & TSX Compatibility

## Goal

Fix the P1 and key P2 correctness gaps identified in `docs/tsx-runtime-audit.md` while strictly adhering to `VISION.md` (explicit `Context`, zero-magic standard TSX, zero runtime dependencies, and keeping `src/` lean and auditable).

## Key Design Decisions & Scope Guardrails

1. **Stay true to `VISION.md`**:
   - **In scope**: Reactive graph error recovery & cycle safety, global mutation epoch for unobserved computed diamonds, DOM live-range ownership, `<For>` duplicate-key validation & stable-row fast path, nested `ErrorBoundary` fallback forwarding, `Portal`/`Dialog` rollback & children disambiguation, `createElement` fallback for `react-jsx`, JSX type alignment (`currentTarget`, component return types), lazy `defaultRouter` for tree-shaking, `untrack` export, `ctx.watch()` returning `stop()`, and `check-underreact.ts` improvements.
   - **Explicitly out of scope for `src/`**: SolidJS-style control-flow wrappers (`Show`, `Switch/Match`, `Dynamic`, `Index`), `mergeProps`/`splitProps`, `prop:*`/`attr:*`/`use:*` directives, `createComputed`/`createRenderEffect`, `getOwner`/`runWithOwner`, `Suspense`, SSR/hydration, LIS list diffing, and template compilers.
2. **Error propagation in `ComputedNode`**:
   - `refresh()` updates value/error state and version without throwing; only `get()` and `peek()` throw `this.errorValue`. This allows error states to propagate cleanly through multi-layer `computed` chains and lets downstream `computed` catch upstream errors.
3. **Cycle detection without graph pollution**:
   - `ComputedNode.get()` checks `this.computing` before `refresh()` and `trackSource()`, throwing immediately so cyclic back-edges are never recorded into `sources` or `observers`.
4. **Per-effect loop detection**:
   - Replace the global 100-iteration flush cap with a per-`EffectNode` execution cap (100 runs per flush) so deep acyclic chains succeed while true cycles are still caught.
5. **Explicit lifecycle error contract**:
   - Synchronous render/reactive DOM binding errors propagate to `ErrorBoundary` (including nested fallback errors forwarding to outer boundaries). `ctx.watch` errors propagate to the signal setter; `ctx.onMount` errors dispatch to ancestor `ErrorBoundary` if present, otherwise report via `console.error`.

## Execution Phases

### Phase 1: Reactive Graph & Context Transactions
- `src/signal.ts`:
  - Fix B01 (non-throwing `refresh()`, error version propagation).
  - Fix B02 (reject cyclic back-edges before `trackSource()`, cover `refresh()` with `computing` guard).
  - Fix B03 (re-check source versions after initial/re-entrant `EffectNode.run()` and schedule flush).
  - Fix B16 (per-effect run count limit in `flushPendingEffects()`).
  - Add `globalVersion` + `ComputedNode.verifiedVersion` to eliminate exponential re-validation on unobserved diamond graphs.
- `src/context.ts` & `src/index.ts`:
  - Fix B04 (roll back current-run `onCleanup` callbacks if `watch` callback throws).
  - Fix B14 (`untrack` cleanups and re-check `disposed`/`stopped` after `flushCleanups()`).
  - Return idempotent `stop: () => void` from `ctx.watch()`.
  - Clear `mountCallbacks` and `errorHandler` on `dispose()`.
  - Export `untrack` from `src/index.ts`.
- Tests: Add comprehensive regression tests in `tests/signal.test.ts`, `tests/context.test.ts`, and `tests/audit-regressions.test.tsx`.

### Phase 2: DOM Range Ownership, `<For>`, `ErrorBoundary`, `Portal`/`Dialog`
- `src/dom.ts`:
  - Fix B05 (mount arrays/Fragments via live DOM range / DocumentFragment or anchor-aware container so sibling `ref` mutations during mount never commit stale node snapshots).
  - Fix B10 (re-sync controlled `<select value={...}>` after dynamic child updates via lightweight post-commit hook).
  - Fix B12 (disallow/warn and clean up when `innerHTML` and `children` are mixed).
  - Fix B15 (route `onMount` errors to ancestor `ErrorBoundary` when present).
- `src/for.ts`:
  - Fix B06 (detect duplicate keys before preparing rows, throw descriptive error, keep previous state intact).
  - Fix B11 (preserve HTML/SVG namespace semantics inside `<foreignObject>`).
  - Add stable-row fast path (`endAnchor.nextSibling === cursor`).
- `src/error-boundary.ts`:
  - Fix B09 (forward fallback render/update errors to outer `ErrorBoundary` after rolling back failed fallback context).
  - Fix B11 (preserve namespace semantics inside `<foreignObject>`).
- `x/ui/portal.ts` & `x/ui/dialog.ts`:
  - Fix B08 (idempotent resource teardown on `bindPortal` mount failure: scroll lock, escape handler, host node).
  - Fix B17 (distinguish zero-arg reactive children thunks from explicit render functions taking `(ctx)` / `(close)`).
  - Fix B18 (initialize `resolver` before setting `current` in `createConfirm`).
- Tests: Unit tests + Chromium E2E tests for real DOM behavior (`select`, `foreignObject`, `Portal`, `Fragment` ref, `ErrorBoundary`).

### Phase 3: TSX Compatibility, Types, Tree-Shaking & Static Checks
- `src/jsx-runtime.ts`, `src/jsx-dev-runtime.ts`, `src/index.ts`:
  - Fix B07 (export `createElement` compatible with TS/Oxc `react-jsx` key-after-spread fallback, varargs children, and key precedence).
  - Align `Component` / `JSX.Element` / `ComponentResult` types with runtime `ChildValue`.
  - Add typed `currentTarget` on DOM `EventHandler<T, E>` (e.g., `e.currentTarget.value` on `<input>`).
  - Fix B13 (clarify `mount(container, fn)` root semantics and types) & B19 (normalize `class`/`className` precedence before binding).
- `src/router.ts`:
  - Lazily initialize `defaultRouter` so signal-only bundles tree-shake router code.
- `scripts/check-underreact.ts`:
  - Detect `read(sig)` misuse and eager `.get()` snapshot variables used in JSX.
- Tests: JSX compilation contract tests (TS + Vite build), bundle tree-shaking test, typecheck, `pnpm run verify`.

## Risks

- Changing `ComputedNode.refresh()` to non-throwing affects how `EffectNode.runIfNeeded()` catches errors; must verify all existing error recovery tests and ensure errors still propagate out of `signal.set()` when unhandled.
- Changing `ctx.watch()` return type from `void` to `() => void` is backwards-compatible, but must ensure existing callers and `x/ui/*` remain clean.
- `Portal`/`Dialog` children vs render-prop disambiguation (B17) must not break existing callers in `site/` or `examples/`.

## Outcome

All three phases shipped and passed full verification (`pnpm run verify`: typecheck across core/examples/site, 94 Vitest unit tests including Vite tree-shaking contract test, `check:jsx`, and Playwright Chromium E2E with 0 console errors).

### What Shipped
- **Phase 1 (`src/signal.ts`, `src/context.ts`, `src/index.ts`)**:
  - Fixed B01 (non-throwing `ComputedNode.refresh()`, error version propagation, downstream `try/catch` recovery).
  - Fixed B02 (cyclic dependency guard before `trackSource()`, no back-edge pollution or observer leaks).
  - Fixed B03 (re-check source versions after `EffectNode.run()` and flush re-entrant initial writes).
  - Fixed B04 & B14 (LIFO cleanup rollback on throwing watch callback; untracked cleanups; re-check disposed/stopped after cleanup).
  - Fixed B16 (per-effect execution cap of 100 in `flushPendingEffects()` instead of global batch cap).
  - Added global `globalVersion` + `ComputedNode.verifiedVersion` to bound unobserved diamond re-validation.
  - Exported `untrack()` publicly and returned idempotent `stop: () => void` from `ctx.watch()`.
- **Phase 2 (`src/dom.ts`, `src/context.ts`, `src/for.ts`, `src/error-boundary.ts`, `x/ui/portal.ts`, `x/ui/dialog.ts`)**:
  - Fixed B05 (live `DocumentFragment` materialization for arrays and `Fragment`s so sibling `ref` mutations never commit stale snapshots).
  - Fixed B06 (duplicate `<For>` key detection before row preparation, throwing descriptively while preserving prior state).
  - Fixed B08 (idempotent rollback in `bindPortal` on mount failure: scroll lock, Escape handler, host node, focus).
  - Fixed B09 (nested `ErrorBoundary` rolls back failed fallback context and forwards error to outer boundary).
  - Fixed B10 (`WeakMap`-backed `syncControlledSelect` re-syncs `<select value={...}>` after dynamic child updates).
  - Fixed B11 (`isSvgParent` preserves XHTML namespace inside `<foreignObject>` for `<For>` and `<ErrorBoundary>`).
  - Fixed B12 (explicit error when both `innerHTML` and `children` are set on the same element).
  - Fixed B15 (`ctx.onMount` errors dispatch to ancestor `ErrorBoundary` when present).
  - Fixed B17 (`Portal`/`Dialog` treat zero-arg function children as reactive thunks; added optional `render` prop).
  - Fixed B18 (`createConfirm` initializes resolver before updating `current`).
  - Added `<For>` stable-row fast path (`endAnchor.nextSibling === cursor`) and single-pass `applyStyle` entries.
- **Phase 3 (`src/jsx-runtime.ts`, `src/dom.ts`, `src/index.ts`, `src/router.ts`, `scripts/check-underreact.ts`)**:
  - Fixed B07 (`createElement` export for `react-jsx` key-after-spread fallback, varargs children, and `__self`/`__source` stripping).
  - Fixed B13 & B19 (narrowed `mount` root type; normalized `class`/`className` precedence so only the last wins).
  - Added typed `EventHandler<T, E>` (`e.currentTarget: T`) and aligned `Component` / `JSX.ElementType` return types with `ChildValue`.
  - Lazily initialized `defaultRouter` in `src/router.ts` so signal-only bundles tree-shake router code completely.
  - Enhanced `scripts/check-underreact.ts` to flag bare `read(sig)` calls in JSX.

### Deviations & Follow-ups
- Kept `check-underreact.ts` focused on zero-false-positive AST checks (`bare .get()` and `bare read()`); variable-flow snapshot tracking (`const v = sig.get(); return <div>{v}</div>`) can be added in a future pass if needed.
- Real-browser Playwright E2E currently exercises the desktop demo; adding a dedicated Chromium E2E spec for `<select>` dynamic options and `<foreignObject>` namespaces is a clean follow-up.

