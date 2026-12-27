# Plan: Static Vet (`check-underreact`) & Core Runtime Diagnostics (v1.1)

## Goal

Add high-ROI, zero-dependency safety rails to `underreact` while strictly preserving `VISION.md` (lean ~2.5k-line auditable core, zero compiler magic, zero runtime dependencies, and zero-config TS-source-only vendoring):

1. **Static Vet (`scripts/check-underreact.ts`)**: Keep the fast, zero-config AST checker (~50ms) and expand it to catch the highest-impact reactivity mistakes with near-zero false positives.
2. **Core Runtime Diagnostics (`src/signal.ts`, `src/context.ts`)**: Add minimal, surgical diagnostics directly in core hot-error paths without introducing a `DevHooks` event bus or a separate `x/dev` package.

---

## Key Design Decisions & Trade-offs

1. **Pure AST over `ts.createProgram`**:
   - Keeping `scripts/check-underreact.ts` AST-only preserves ~50ms execution and zero-config portability when vendored into downstream apps (Wails/Tauri/Bun).
   - High-false-positive or heuristic rules (`bare-signal-read-in-setup`, `uncleaned-resource`, static `broad-thunk-boundary`) are intentionally deferred.
2. **Surgical core checks over `x/dev` + `DevHooks`**:
   - Avoids instrumenting every signal/effect/context allocation across `src/` just for debug counters (`goleak`) or fragile `isConnected` orphan checks.
   - Instead, put deterministic, zero-overhead checks directly where errors happen:
     - Writing a signal during `computed()` evaluation throws immediately (catches both direct and indirect helper writes).
     - Exceeding `MAX_EFFECT_RUNS` includes a short trace of the repeating effect/write cycle.
     - Calling `ctx.watch()` / `ctx.onMount()` on an already-disposed `Context` emits a clear `console.warn` while remaining a safe no-op.
3. **Inline escape hatch**:
   - Support `// underreact-ignore [<rule-id>]` (and `{/* underreact-ignore [<rule-id>] */}`) on the same or preceding line so legitimate edge cases never block CI.

---

## Scope & Steps

### Step 1: Upgrade `scripts/check-underreact.ts`
- Add `rule` IDs to `Diagnostic`:
  - `bare-signal-read-in-jsx`: direct `.get()` / `read(...)` in JSX outside reactive thunks, **plus** lexical tracking of local snapshot variables (`const v = sig.get(); ... <div>{v}</div>`).
  - `state-in-reactive-thunk`: calling `signal(...)` or `computed(...)` inside a JSX `{() => ...}` reactive thunk.
  - `write-in-computed`: calling 1-arg `.set(...)` or `.update(...)` inside `computed(() => ...)` (1-arg check avoids `Map.set(k, v)` false positives).
- Add `// underreact-ignore [<rule-id>]` suppression support.
- Print `[<rule-id>]` in CLI output.

### Step 2: Core Runtime Diagnostics
- `src/signal.ts`:
  - Track `activeObserver instanceof ComputedNode` in `SignalNode.set()` and throw an explicit error (`underreact: cannot write to a signal inside computed()`) before mutating state.
  - When `flushPendingEffects()` approaches `MAX_EFFECT_RUNS`, capture a compact trace of recent effect labels / signal writes and include it in the `infinite reactive update cycle detected` error message.
- `src/context.ts`:
  - Emit `console.warn` when `ctx.watch()` or `ctx.onMount()` is called on an already-disposed `Context` (preserving safe no-op behavior).

### Step 3: Tests & Verification
- Expand unit tests for `checkSource` (snapshot variables, `state-in-reactive-thunk`, `write-in-computed`, `underreact-ignore`, and negative cases like `Map.set(k, v)`).
- Add runtime tests in `tests/signal.test.ts` and `tests/context.test.ts` for write-in-computed, cycle trace diagnostics, and disposed-context warnings.
- Run `pnpm run verify` (`typecheck`, `test`, `check:jsx`, `test:e2e`) and confirm zero false positives across `src/`, `x/`, `tests/`, `examples/`, and `site/`.

---

## Deferred (Revisit Only If Real Pain Recurs)
- `ts.createProgram` type-aware CLI mode
- `x/dev` runtime package (`assertNoLeaks` / `goleak`, `DevHooks` bus, orphan DOM `isConnected` checks, `ref` remount churn detector)

---

## Outcome

- **Shipped**:
  - Upgraded `scripts/check-underreact.ts` (pure AST, zero-config, scans `.ts` and `.tsx`) with rule IDs (`bare-signal-read-in-jsx` including local snapshot variable tracking and returned zero-arg thunk support, `state-in-reactive-thunk`, `write-in-computed`) and inline/previous-line `underreact-ignore` suppression.
  - Added surgical runtime diagnostics in `src/signal.ts` (rejecting signal writes inside `computed()` via tree-shake-safe `ObserverNode.isComputed`, plus recent cycle step traces when `MAX_EFFECT_RUNS` is exceeded) and `src/context.ts` (warning on `ctx.watch()` / `ctx.onMount()` after disposal).
  - Added unit tests across `tests/router-and-check.test.tsx`, `tests/signal.test.ts`, and `tests/context.test.ts`.
- **Deviations from original draft**:
  - Intentionally dropped `ts.createProgram`, `DevHooks`, `x/dev`, `goleak`-style leak counters, and `isConnected` orphan checks to keep `src/` lean, tree-shakeable (signal-only bundle remains `< 3000` bytes unminified), and aligned with `VISION.md`.
- **Verification**:
  - `pnpm run verify` passed (`typecheck`, 102/102 Vitest tests, `check:jsx` across `src`/`x`/`tests`/`examples`/`site`, and Playwright E2E).
