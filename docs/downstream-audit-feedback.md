# Downstream Usage Audit & Feedback for `underreact`

> **Scope:** Cross-repository audit of **13 real downstream `underreact` applications** (`feedoverflow`, `daylog`, `gitnap`, `gocode`, `health`, `mediatracker`, `one-hub`, `personal-finance`, `proxycat`, `roy2100.github.io`, `underreact-chart`, `underreact-tutorial`, `y-stock`).
>
> **Purpose:** Ground every proposed change to `src/`, `x/`, `scripts/check-underreact.ts`, and `AGENTS.md` in verified production pain—strictly filtered through [`VISION.md`](../VISION.md) and the core guardrail in [`AGENTS.md`](../AGENTS.md) (*"Ground core API additions in real downstream usage"*).

---

## Executive Summary

Across 13 production apps, `underreact`'s core architecture (run-once setup, explicit `Signal<T>`, explicit `ctx: Context`) holds up well: zero VDOM surprises, clean tree-scoped cleanup in most components, and tiny bundles.

However, **even in apps that pass `check-underreact.ts` with zero diagnostics** (such as `feedoverflow`), the same small set of anti-patterns and ergonomic gaps recur across the ecosystem:

1. **Unintended branch teardown/remount** (≥7/13 apps): Outer JSX thunks read object, array, or multi-state signals and return stateful subtrees or `<For>` lists—destroying input focus, restarting media sessions, re-creating `ResizeObserver`s, and defeating fine-grained inner bindings.
2. **Container-allocating `ctx.watch` sources with derived fields** (≥6/13 apps): Multi-signal watchers return fresh tuples/objects (`() => [getMs(), read(title), read(artist)] as const`). When an upstream signal changes without changing the derived tuple elements, `Object.is` still treats the new container as changed and re-runs side effects.
3. **Overlay ergonomic gap** (≥5/13 apps): Multi-step modals need Escape to unwind a sub-view while backdrop click closes the modal; `x/ui/dialog` currently hardcodes Escape to `onClose`, nudging apps toward custom modal overlays that lose LIFO Escape stacking and ref-counted scroll locking.
4. **Run-once lifecycle edge traps** (≥5/13 apps): Binding a `ResizeObserver` in parent `onMount` to a `ref` inside a conditional branch (observer sticks to the detached node after branch recovery), creating timers after `await` without checking `ctx.signal.aborted`, and measuring layout in default `flush: "sync"` watchers.

None of these require bloating the core or adding compiler magic. **Most of the recurring pain can be eliminated** with:
- **2 high-precision AST fixes/rules** in `scripts/check-underreact.ts` (zero runtime cost),
- **2 tiny, orthogonal API additions** (`WatchOptions<T>.equals` in `src/context.ts`, `DialogProps.onEscape` in `x/ui/dialog.ts`), and
- **compact, surgical additions** to `src/AGENTS.md` and `x/AGENTS.md`.

---

## Cross-Project Evidence Matrix

Counts represent **verified lower bounds** from production code (excluding `vendor/underreact` and test files):

| Pattern | Verified Apps | Production Impact | Caught by `check-underreact.ts` Today? |
| --- | --- | --- | --- |
| **1. Branch thunk reads object/array/enum signal & remounts subtree** | **≥7 / 13**: `feedoverflow`, `daylog`, `gocode`, `health`, `mediatracker`, `one-hub`, `personal-finance` | **High** — loses input focus while typing (`health/Reports.tsx:206`), remounts `<PodcastPlayer>` on track change (`feedoverflow/App.tsx:437`), remounts `<TrendChart>` on bar click (`feedoverflow/App.tsx:589`), tears down `<For>` rows | **Partial** — `for-in-signal-thunk` misses `read(sig)` and nested JSX thunks; misses non-`<For>` remounts |
| **2. `ctx.watch` allocates fresh array/object over derived values** | **≥6 / 13**: `feedoverflow`, `gocode`, `mediatracker`, `one-hub`, `personal-finance`, `y-stock` | **Med–High** — `Object.is` always `false` on fresh containers; fires redundant side effects when derived fields stay equal (`useMediaSession.ts:61`, `PreviewModal.tsx:92`, `MainChart.tsx:56`) | **No** |
| **3. Custom overlay / Escape / click-outside instead of `x/ui/*`** | **≥5 / 13**: `feedoverflow`, `daylog`, `gitnap`, `mediatracker`, `proxycat` | **Medium** — loses LIFO Escape stack & ref-counted scroll lock, duplicates boilerplate | **No** (ergonomic gap in `x/ui/dialog` + separate native `<dialog>` use cases) |
| **4. Sync DOM measurement or timer/microtask focus shims** | **≥5 / 13**: `feedoverflow`, `gitnap`, `gocode`, `one-hub`, `personal-finance`, `y-stock` | **Medium** — `scrollHeight` / `offsetTop` read before reactive DOM flush (`GrowingTextarea.tsx:39`, `ArticleList.tsx:80`) | **No** (`flush: "post"` just shipped; needs adoption + docs) |
| **5. Async race / post-unmount timer creation** | **≥5 / 13**: `feedoverflow`, `daylog`, `gocode`, `mediatracker`, `one-hub`, `personal-finance` | **Medium** — out-of-order directory overwrite (`FilesPage.tsx:114`), orphaned timer created after `await` (`Transcript.tsx:57`) | **No** |
| **6. Coarse external/object subscriptions & repeated `computed` field unpackers** | **≥4 / 13**: `feedoverflow`, `daylog`, `mediatracker`, `one-hub` | **Low–Med** — high-frequency DOM style rewrites (`PodcastPlayer.tsx:42`), 15+ boilerplate `computed` lines (`ArticleReader.tsx:221`) | **No** |
| **7. JSX descriptors rebuilt inside `computed()`** | **1 / 13**: `feedoverflow` (`ArticleReader.tsx:513`) | **Low–Med** — unrelated signal updates recompute the entire `ActionItem[]` array with fresh `JSXElement` descriptors, forcing full menu rematerialization on the consumer side | **No** |

---

## Tier 1: Static Checker Upgrades (`scripts/check-underreact.ts`)

**Why start here:** Zero runtime bytes, zero core complexity, ~50ms pure-AST execution, and immediate protection across all vendored apps.

### 1.1 Fix two real bypasses in `for-in-signal-thunk` (Priority: P0)

**Evidence:**
- `feedoverflow/client/src/components/CollectionsPanel.tsx:47-79` reads `const list = read(collections)` in an outer thunk and renders `<For each={() => read(collections)}>`. Because `scanForInSignalThunk` (`scripts/check-underreact.ts:537`) only tracks `.get()` and ignores `read(...)`, it passes silently while tearing down every row on every update.
- `feedoverflow/client/src/components/FeedSidebar.tsx:449-495` reads `archivedFeeds.get().length > 0` in an outer thunk, then nests `{() => archivedOpen.get() ? <For each={archivedFeeds}> : null}`. Because `scanForInSignalThunk` stops at `isFunctionBoundary(node)`, the nested `<For>` escapes detection even though the outer thunk destroys it on every `feeds` change.

**Proposal:**
- Treat `read(expr)` identically to `expr.get()` inside `scanForInSignalThunk` and `findReferencedSignal`, gated on `lookupBinding("read") === undefined` to avoid shadowing false positives.
- Traverse into **nested zero-arg JSX child thunks** (`JSXExpressionContainer` in child position) when searching for `<For each={...}>` referencing a signal read in an enclosing thunk. Do **not** enter event handlers (`on*`), `ref`, or `<For>`'s own render callback; respect lexical scope shadowing in nested thunks.

### 1.2 Add `redundant-branch-signal-read` (Priority: P1)

**Evidence:**
One of the most deceptive recurring mistakes in downstream apps is thinking a child stays mounted and updates fine-grainedly—so the author passes a reactive thunk prop referencing signal `S`—while the enclosing JSX branch thunk **already read `S.get()` / `read(S)`**, guaranteeing full unmount + remount on every change to `S`:

```tsx
// feedoverflow/client/src/App.tsx:437-450 (rendered as `{renderPlayer}` at L530, L627)
const renderPlayer = () => {
  const ep = currentEpisode.get(); // <-- reads object signal: remounts on every track change!
  if (!ep) return null;
  return (
    <PodcastPlayer
      episode={() => currentEpisode.get() ?? ep} // <-- author expected reuse
      ...
    />
  );
};
```

The same contradiction appears in `feedoverflow` at `App.tsx:414-435` (`renderManageModal`), `ArticleList.tsx:228-232` (`SearchTabToggle`), `FeedsPanel.tsx:230-260` (device toggle button), `FeedsPanel.tsx:829-856` (bell button), and `AddFeedPanel.tsx:266-285` (`OpmlTab`).

**Proposal & Pure-AST Guardrails:**
- Detect when a zero-arg JSX branch thunk reads `S.get()` or `read(S)` at top level, returns a JSX element/component, **and** a **reactive prop thunk or nested zero-arg JSX child thunk** inside that returned JSX reads the **same** signal `S`.
- **Resolve local helper identifiers:** In addition to inline `{() => ...}` in `visitJsxChildExpr`, resolve same-scope zero-arg function declarations/const arrows referenced as JSX children (e.g., `{renderPlayer}`, `{renderManageModal}`), otherwise the rule misses its own flagship cases.
- **Explicit false-positive exclusions:** Ignore reads inside `on*` event handlers, `ref` callbacks, and non-zero-arg callbacks (e.g., `onRetry={() => retry(manage.get())}`). Keep `// underreact-ignore redundant-branch-signal-read` for intentional remounts.

### 1.3 Narrowed `watch-new-container` (or defer to docs if noisy)

**Critical nuance from `src/signal.ts`:**
In `underreact`, `ctx.watch(source, cb)` wraps a function `source` in `computed(source)` (`src/context.ts:207`). When `source` reads **only primitive `Signal<T>` values directly** (`() => [a.get(), b.get()] as const`), `SignalNode.set` (`src/signal.ts:212`) already short-circuits identical writes via `Object.is`—so `computed` only re-runs when `a` or `b` genuinely changed, meaning `shallowEqual` would also report unequal.

`Object.is` deduplication **actually breaks** when the container holds **derived expressions** (member access on an object/array signal, conditional guards, or `read()` thunks) where an upstream dependency changes but the resulting tuple elements remain identical:

```tsx
// feedoverflow/client/src/hooks/useMediaSession.ts:61, 73, 84
// When `enabled` is false, `getMs()` is always `undefined`, yet every `position`
// tick allocates a new `[undefined, pos, dur, rate]` tuple and re-runs the callback.
ctx.watch(
  () => [getMs(), read(position), read(duration), read(playbackRate)] as const,
  ([ms, pos, dur, rate]) => { ... },
);
```

**Proposal:**
- Do **not** blindly flag every `ctx.watch(() => [a.get(), b.get()])`—that would produce widespread false positives on valid primitive multi-signal watches.
- Only flag `ctx.watch` (matching `ctx` / `*Ctx` receiver, unwrapping `TSAsExpression` and parens, and skipping when a 3rd options argument is an opaque variable) when:
  1. The source returns an array/object literal,
  2. No `equals` option is provided, **and**
  3. At least one element/property derives from a call/member/conditional expression (e.g., `obj.get().field`, `fn()`, `cond ? a : b`) rather than a bare `sig.get()`.
- Gate rollout by running against all 13 downstream repos first; if signal-to-noise is not clearly high, keep it in `src/AGENTS.md` rather than forcing noise into CI.

---

## Tier 2: Minimal, Orthogonal Core & `x/` Additions

Both proposals are evaluated against [`VISION.md`'s Decision Filter](../VISION.md#decision-filter-before-merging-any-change).

### 2.1 `WatchOptions<T>.equals` in `src/context.ts` (+ `shallowEqual` decision)

**Problem:**
When watching multiple derived values (`useMediaSession.ts:61`, `one-hub/PreviewModal.tsx:92`, `y-stock/MainChart.tsx:56`), `ctx.watch` hardcodes `Object.is(prevValue, nextValue)` (`src/context.ts:276`). Callers cannot deduplicate tuple/object snapshots without duplicating `prevValue` tracking and `onCleanup` guards inside every callback.

**Proposal:**
Extend `WatchOptions` in `src/context.ts` (generic over `T`, keeping `WatchOptions<unknown>` compatible for unparameterized references):

```ts
export interface WatchOptions<T = unknown> {
  immediate?: boolean;
  flush?: "sync" | "post";
  equals?: (prev: T, next: T) => boolean;
}
```

Update `Context.watch<T>` and `ContextImpl.watch<T>` to take `options?: WatchOptions<T>`, and run `equals` **inside `untrack()`** so a custom comparator can never accidentally subscribe to extra signals inside the tracked `effect`:

```ts
const isEqual = options?.equals ?? Object.is;
if (untrack(() => isEqual(prevValue, nextValue))) {
  return;
}
```

**Edge-case semantics (must be covered by unit tests):**
- `immediate: true`: initial run (`initialized === false`) does **not** call `equals`.
- If `equals` throws: handled by `effect`'s `onError` (`!starting && this._handleError(err)`), does not update `prevValue`, and does not prematurely run `flushCleanups()`.
- If `callback` throws: `prevValue` is already updated (matches existing `Object.is` behavior).

**Design trade-off — why `WatchOptions<T>` instead of `computed(fn, { equals })`?**
- Adding `equals` to `WatchOptions<T>` is a ~4-line change in `src/context.ts` with zero impact on `src/signal.ts` hot paths or bundle size of signal-only builds.
- The trade-off is that `computed()` and `ctx.resource()` do not automatically gain custom equality. That is acceptable for now: `ctx.watch()` is where ≥6/13 apps actually allocate tuples/objects for side effects, while `ctx.resource()` can be revisited if multi-field resource keys become a verified bottleneck.
- **Pair with a tiny `shallowEqual` helper (8 lines, exported from `src/index.ts` or `x/`):** Without a standard comparator, every downstream app will copy-paste its own tuple comparator, undermining *"One standard way"*.

**`VISION.md` Decision Filter:**
- **Composition check:** Userland cannot replicate `equals` cleanly without bypassing `ctx.watch`'s `onCleanup` lifecycle.
- **Explicitness check:** Opt-in, explicit, default stays `Object.is`; avoids polymorphic `watch([a, b], ...)` overloads.
- **Auditability & Dependency check:** ~4 lines in `src/context.ts`, zero dependencies.

### 2.2 `DialogProps.onEscape` in `x/ui/dialog.ts`

**Problem:**
In `x/ui/dialog.ts:76-81`, Escape is hardcoded to `props.onClose()`. Multi-step modals (e.g., `feedoverflow/client/src/components/ManageModal.tsx:88-93`) want **backdrop click to close the modal**, while **Escape unwinds one nested sub-view first** (`sub-editor -> list -> close`).

*(Note on composability: Because `bindPortal` registers `options.onEscape` at `x/ui/portal.ts:138` before mounting `render(portalCtx)` at L154, callers **can** technically intercept Escape by registering `portalCtx.defer(pushEscapeHandler(...))` inside `render`. However, doing so requires reaching into `x/ui/portal` internals and manually wiring LIFO handlers for a common modal UX—making `feedoverflow` abandon `Dialog` altogether in favor of a custom `ModalOverlay`.)*

**Proposal:**
Add optional `onEscape?: () => void` to `DialogProps`:

```ts
onEscape: () => {
  if (!closeOnEscape) return;
  (props.onEscape ?? props.onClose)();
},
```

**Explicit contract (no silent confusion):** Document in `DialogProps` JSDoc that `onEscape` is only invoked when `closeOnEscape !== false` (or warn in dev if both `closeOnEscape: false` and `onEscape` are passed). Lower-layer Escape shielding when `closeOnEscape === false` remains intact.

**`VISION.md` Decision Filter:**
- **Explicitness & Auditability:** 1-line change in `x/ui/dialog.ts`, preserves existing LIFO shielding, zero dependencies.

---

## Tier 3: Compact `AGENTS.md` Updates

`src/AGENTS.md` is currently 69 lines—tight enough that coding agents actually read every line. Keep it compact by folding new findings into existing sections rather than adding verbose standalone essays:

### Additions to `src/AGENTS.md`

- **Under Anti-Patterns — branch remounts (expand existing bullet):**
  - Cite the two most destructive variants: (a) reading a whole-form object signal and `.map()`-ing interactive `<input>` rows destroys focus/cursor on every keystroke (`health/Reports.tsx:206` — use keyed `<For>` with per-field signals); (b) reading unrelated list signals inside a branch getter itself (e.g., `read(collections).find(...)` in `ManageModal.tsx:251`) remounts open editors when the list updates—note that `dom.ts` already untracks component setup and branch materialization (`src/dom.ts:529, 636`), so the hazard is specifically inside the **branch getter body**.
  - Avoid building `JSXElement` arrays inside `computed()` (`ArticleReader.tsx:513`): `jsx()` returns plain descriptor objects (not DOM), so unrelated dependency updates produce fresh descriptors and trigger unnecessary consumer-side rematerialization.
- **Under Anti-Patterns — lifecycle & `ref`:**
  - `ref` fires **once on mount** with `T` and is **never called with `null` on unmount** (unlike React).
  - Never bind a long-lived `ResizeObserver` / `IntersectionObserver` in a parent `ctx.onMount` to a `ref` inside a conditional JSX branch (`one-hub/PdfPreview.tsx:170, 328`): when the branch recovers and swaps the DOM node, the observer stays stuck on the detached element. Bind it in the branch child's `ctx.onMount`, or store the node in a signal and use `ctx.watch(elSig, (el, onCleanup) => ...)`.
  - After `await` / `.then()`, check `if (ctx.signal.aborted) return` before creating new timers or follow-up effects (`one-hub/Transcript.tsx:57`, `personal-finance/Tooltip.tsx:81`): `ctx.defer()` already ran at unmount and will not clean up timers scheduled afterward.
- **Under `ctx.watch`:**
  - Note that returning a fresh array/object over derived expressions breaks `Object.is` deduplication; pass `{ equals: shallowEqual }` (once Tier 2.1 ships) or watch primitive values.

### Additions to `x/AGENTS.md`

- **`fromExternal` granularity:** Slice the smallest primitive value in `getSnapshot` (e.g., `() => engine.getSnapshot().isPlaying`), never an entire high-frequency snapshot object (`feedoverflow/PodcastPlayer.tsx:42` rewrote unrelated button styles 4×/sec because `snap` included `currentTime`).

---

## Tier 4: Explicitly Deferred / Non-Goals

Following `VISION.md` and `AGENTS.md` (*"Guard orthogonality over 'helpful' coupling"*), we intentionally **reject or defer** the following:

| Idea | Why We Say No (For Now) |
| --- | --- |
| **Native `<dialog>` / `topLayer?: boolean` in `x/ui/dialog.ts`** | `mediatracker/ImageLightbox.tsx:19` and `daylog/web/src/components/Lightbox.tsx:15` need native `<dialog>.showModal()` top-layer behavior above embedded editors. Native `<dialog>` uses the browser `cancel` event, `::backdrop`, and native top-layer stack—which conflicts with `x/ui/portal.ts`'s `keydown` LIFO `escapeStack`, `lockBodyScroll()`, and `overlayClass` (especially when a non-native `Popover`/`Select` opens inside a native `<dialog>`). Keep native `<dialog>` lightboxes as ~45-line app-level components. |
| **`jsx-in-computed` lint rule in `check-underreact.ts`** | Observed in only **1/13 apps** (`feedoverflow/ArticleReader.tsx:513`)—below our recurrence bar—and must stop at `isFunctionBoundary` to avoid false-flagging `computed(() => [{ renderIcon: () => <Icon /> }])`. Document in `src/AGENTS.md` instead. |
| **Auto field-unpacker / `createStore` / `Proxy` state** | Although 3–4 apps wrote repetitive `computed(() => obj.get().field)` blocks, introducing a second reactivity style violates *"One standard way"* and *"No `Proxy` reactivity"*. |
| **`x/router` helpers (`NavLink`, typed search params)** | Only 2/13 apps (`health`, `personal-finance`) wrapped router helpers. Wait for a 3rd independent app need before standardizing. |
| **Type-aware `ts.createProgram` mode in `check-underreact.ts`** | Would destroy ~50ms zero-config vendoring. Pure AST rules + `// underreact-ignore` remain the right trade-off. |
| **Default deep/shallow equality in `computed()` or `ctx.watch()`** | Implicit structural comparison hides cost and breaks referential predictability. Opt-in `WatchOptions<T>.equals` keeps the default fast and explicit. |

---

## Implementation & Verification Plan

1. **Tier 2.1 (`src/context.ts`) & Tier 2.2 (`x/ui/dialog.ts`)**:
   - Implement `WatchOptions<T>.equals` with `untrack(() => isEqual(prevValue, nextValue))` + optional `shallowEqual` helper, and `DialogProps.onEscape`.
   - Add Vitest coverage for `equals` (dedup, `untrack` safety, `immediate: true`, throwing `equals` without premature cleanup) and `Dialog` `onEscape` / `closeOnEscape` interaction.
2. **Tier 1 (`scripts/check-underreact.ts`)**:
   - Fix `for-in-signal-thunk` (`read()` with shadowing check + nested zero-arg JSX child thunks).
   - Add `redundant-branch-signal-read` (supporting same-scope function identifiers like `{renderPlayer}`, excluding `on*`/`ref`/non-zero-arg callbacks).
   - Prototype narrowed `watch-new-container` and **benchmark against all 13 downstream repos** as a real-world regression corpus; ship only if false-positive rate is near zero.
3. **Tier 3 (`src/AGENTS.md`, `x/AGENTS.md`)**:
   - Fold the concise anti-pattern bullets into existing sections without bloating file length.
4. Run `pnpm run verify` (`typecheck`, `test`, `check:jsx`, `test:e2e`).

---

## Outcome

### What Shipped

- **Tier 2.1 (`src/context.ts`, `src/index.ts`, `tests/context.test.ts`)**:
  - Extended `WatchOptions<T = unknown>` with `equals?: (prev: T, next: T) => boolean` and updated `Context.watch<T>` / `ContextImpl.watch<T>`.
  - Custom comparators execute inside `untrack(() => equals(prevValue, nextValue))` (default path keeps direct `Object.is` without closure allocation); `immediate: true` skips `equals` on the initial run; thrown comparator errors route to `ErrorBoundary` without updating `prevValue` or prematurely flushing `onCleanup`.
  - Added and exported zero-dependency `shallowEqual<T>` (handles `Object.is`, arrays, plain / null-prototype objects, and safely rejects non-plain objects like `Date`/`Map`/`Set` when references differ).
- **Tier 2.2 (`x/ui/dialog.ts`, `x/ui/ui.test.tsx`)**:
  - Added optional `DialogProps.onEscape?: () => void` with JSDoc documenting its interaction with `closeOnEscape: false` (Escape is ignored by both `onEscape` and `onClose` while continuing to shield lower overlay layers).
- **Tier 1 (`scripts/check-underreact.ts`, `tests/router-and-check.test.tsx`)**:
  - Upgraded `for-in-signal-thunk` to recognize `read(expr)` (gated on `read` shadowing), traverse nested zero-arg JSX child thunks with lexical shadowing tracking, and resolve same-scope zero-arg helper identifiers (`{renderList}`).
  - Added `redundant-branch-signal-read` for inline `{() => ...}` and same-scope zero-arg helpers (`{renderPlayer}`), covering reactive prop thunks and nested zero-arg JSX child thunks while excluding `on*`, `ref`, `<For each>`, and non-zero-arg callbacks, with per-node deduplication across nested thunks.
  - Shipped narrowed `watch-new-container` after passing the 13-repo benchmark gate with 0 false positives.
- **Tier 3 (`src/AGENTS.md`, `x/AGENTS.md`)**:
  - Folded `WatchOptions.equals`/`shallowEqual`, `DialogProps.onEscape`, branch-remount / `JSXElement`-in-`computed` / `ref`-in-branch / post-`await` timer anti-patterns, and `fromExternal` snapshot granularity into existing sections (+1 line each).

### Deviations from Plan

- None; `watch-new-container` passed the empirical precision gate and shipped enabled by default.

### 13-Repo Benchmark (`scripts/check-underreact.ts`)

Scanned **415 production TS/TSX files** across all 13 downstream repos (excluding `vendor/underreact`, `node_modules`, `dist`, and test files):

| Rule | Hits | Repos Hit | Precision Assessment |
| --- | ---: | ---: | --- |
| `for-in-signal-thunk` | 4 | 2 (`feedoverflow`: 2, `gocode`: 2) | **4 TP / 0 FP** (caught both `feedoverflow` bypasses + 2 nested `<For>` bugs in `gocode/SourceControlView.tsx`) |
| `redundant-branch-signal-read` | 100 | 8 (`mediatracker`: 36, `personal-finance`: 23, `feedoverflow`: 14, `proxycat`: 13, `one-hub`: 9, `daylog`: 2, `gocode`: 2, `gitnap`: 1) | High precision; deduped across nested thunks and multi-use helpers; spot-checked `feedoverflow`, `one-hub`, `proxycat`, `personal-finance` with 0 FP observed |
| `watch-new-container` | 16 | 7 (`feedoverflow`: 4, `gitnap`: 4, `mediatracker`: 3, `gocode`: 1, `one-hub`: 1, `personal-finance`: 1, `y-stock`: 1) | **16 TP / 0 FP** (every hit allocates a fresh array/object over derived fields or `MaybeReactive` thunks without `{ equals: shallowEqual }`) |

### Verification

- `pnpm run verify` passed cleanly:
  - `typecheck`: all 4 `tsconfig.json` projects passed
  - `test`: 14 test files, **170 / 170** tests passed
  - `check:jsx`: 0 diagnostics across `src`, `x`, `tests`, `examples`, and `site`
  - `test:e2e`: `examples/desktop-demo/e2e.mjs` + `scripts/adversarial-e2e.mjs` (M04–M15) passed with 0 console errors
