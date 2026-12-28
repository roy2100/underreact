# underreact — Agent Usage Guide

`underreact` is a Go-style, zero-magic, zero-VDOM TSX framework. Components run **once** on mount; all reactivity is explicit via `Signal<T>` and all lifecycle cleanup is explicit via `ctx: Context`.

## Core API

- **State (`src/signal.ts`)**:
  - `const count = signal(0)` -> `count.get()`, `count.peek()`, `count.set(1)`, `count.update(n => n + 1)`.
  - `const doubled = computed(() => count.get() * 2)` -> lazy, cached, glitch-free `ReadonlySignal<T>`.
  - `batch(() => { a.set(1); b.set(2); })` -> coalesces synchronous writes.
  - `untrack(() => sig.get())` -> reads signals without establishing reactive dependencies.
  - `MaybeReactive<T>` & `read(val)` -> accept plain values, `ReadonlySignal<T>`, or thunks `() => T` in reusable component props without rewriting unwrap helpers.
- **Lifecycle & Async (`src/context.ts`)**:
  - Every component has signature `(props: P, ctx: Context) => ChildValue`.
  - `ctx.defer(fn)` -> runs cleanup in LIFO order when component/branch unmounts.
  - `ctx.onMount(fn)` -> runs once after the component's DOM nodes are attached to the document (use for `focus()` / layout measurement). Errors dispatch to the nearest ancestor `<ErrorBoundary>` when present.
  - `ctx.signal` -> `AbortSignal`, automatically aborted on dispose.
  - `ctx.derive()` / `ctx.dispose()` -> child context cascaded with parent.
  - `const stop = ctx.watch(source, (val, onCleanup) => { ... }, { immediate?: boolean })` -> explicit watcher returning an idempotent `stop()` disposer; `onCleanup` runs untracked before re-execution, on error rollback, and on dispose.
  - `const res = ctx.resource(sourceOrNull, (val, abortSignal) => fetch(...))` -> exposes `res.loading`, `res.data`, `res.err`, `res.reload()`. Auto-aborts previous in-flight request on source change or dispose.
- **DOM, List & Routing**:
  - `mount(container, App)` or `mount(container, <App />)` -> returns `unmount()`.
  - `<For each={items} key={(it) => it.id}>{(item, itemCtx) => <Row item={item} />}</For>` -> `item` is a `ReadonlySignal<T>` updated in place when the same key changes; DOM nodes are reused, removed `itemCtx` is disposed, and duplicate keys throw explicitly.
  - `<ErrorBoundary fallback={(err, reset) => ...}>{children}</ErrorBoundary>` -> isolates synchronous render/update/`onMount` crashes per panel, disposes partial `ctx`, forwards fallback errors to outer boundaries, and recovers via `reset()`.
  - `<Router routes={[{ path: "/notes/:id", component: NoteView }]} fallback={NotFound} />`, `navigate("/notes/1", { replace?: boolean })`, `currentRoute`, or isolated `createRouter({ mode: "hash" | "history" | "memory" })` -> exposes `currentRoute`, `pathname`, and `search` signals (`Router` subscribes to `pathname` only, so query/hash updates do not remount active routes; default router is lazily initialized for tree-shaking).

## Official Extensions (`x/` — Zero Runtime Dependencies)

- **`underreact/x/context`** (`x/context.ts`):
  - `createContextKey<T>(name, defaultValue?)`, `provide(ctx, key, val)`, `inject(ctx, key)`, `injectOptional(ctx, key)` -> Go-style dependency passing along `ctx.parent` (backed by `WeakMap`, zero Provider wrappers).
  - `fromExternal(ctx, subscribe, getSnapshot)` -> bridges external subscribe/snapshot stores into a `ReadonlySignal<T>` with automatic `ctx.defer` cleanup.
- **`underreact/x/testing`** (`x/testing.ts`):
  - `render(ui, { container?, baseElement?, setup? })`, `renderHook(fn)`, and `cleanup()` -> zero-dependency test harness compatible with native DOM queries or `@testing-library/dom`.
- **`underreact/x/icon`** (`x/icon/lucide.ts`):
  - `<Icon icon={Search} size={18} strokeWidth={2} />` -> structural `IconNode` adapter compatible with `lucide` icon exports (zero dependency on `lucide`; supports reactive `MaybeReactive` props).
- **`underreact/x/ui/*`** (headless, unstyled primitives using `data-state` & WAI-ARIA):
  - `underreact/x/ui/portal`: `Portal`, `bindPortal`, reference-counted `lockBodyScroll()`, and LIFO `pushEscapeHandler()` for nested overlays. Supports reactive zero-arg thunk `children` or explicit `render={(portalCtx) => ...}`.
  - `underreact/x/ui/dialog`: `Dialog`, `AlertDialog`, and promise-based `createConfirm<T>()` (auto-settles superseded prompts with `false`). Supports reactive zero-arg thunk `children` or explicit `render={({ close }, ctx) => ...}`.
  - `underreact/x/ui/tabs`: `Tabs` with horizontal/vertical arrow keys, `Home`/`End`, disabled skipping, and roving DOM focus.
  - `underreact/x/ui/select`: `Select` with viewport-aware flip positioning, keyboard navigation, LIFO Escape, and `renderIcon`/`renderIndicator` slots.
  - `underreact/x/ui/popover`: `Popover` with controlled/uncontrolled state, viewport-aware flip & align positioning, custom `renderTrigger` or built-in button trigger, outside-click dismissal, and LIFO Escape.

## Reactive Binding Rules (CRITICAL)

1. **Direct Signal**: `<div>{count}</div>`, `<input value={query} />` -> fine-grained reactive update.
2. **Thunk**: `<div>{() => count.get() * 2}</div>`, `{() => show.get() ? <A /> : <B />}` -> reactive; switching branches disposes old `ctx` before mounting new branch.
3. **Plain value**: `<div>{label}</div>` -> static, written once.

## Anti-Patterns (DO NOT DO)

- **NEVER call `.get()` or `read()` directly at top level of JSX**:
  - Bad: `<div>{count.get()}</div>` or `<div>{read(label)}</div>` (evaluates once, never updates!)
  - Good: `<div>{count}</div>` or `<div>{() => count.get() * 2}</div>` or `<div>{() => read(label)}</div>`
  - Run `pnpm run check:jsx` (`node scripts/check-underreact.ts <dir>`) to catch mistakes.
- **NEVER combine `innerHTML` and `children` on the same element** (throws explicitly to prevent lost anchors and leaked subscriptions).
- **NEVER use React hooks or implicit cleanup** (`useState`, `useEffect`, `onCleanup`). Use `signal()` and `ctx.watch()` / `ctx.defer()`.
- **NEVER forget `ctx.defer`** when attaching `window` / `document` listeners or `setInterval`.
- **NEVER rely on `Proxy` or mutating objects in place**: always call `sig.set(next)` / `sig.update(...)` with a new reference.
- **NEVER read an object/array signal directly inside a JSX branch thunk that returns elements** (`{() => { const s = objSig.get(); return <Span>{s.label}</Span>; }}`): every new object reference will tear down and remount the branch (replaying CSS animations and losing local state). Derive primitive `computed()` guards (`string` / `boolean` / `number`) so `Object.is` deduplication keeps the branch mounted.
- **NEVER assume React DOM quirks**:
  - Use `onInput` for text `<input>` / `<textarea>` live updates (`onChange` is for checkboxes / `<select>`).
  - JSX `on*` event names are lowercased (`onClick` -> `click`); for case-sensitive custom events or listener options (`passive`, `capture`), bind via `ref` + `addEventListener` + `ctx.defer`.
  - Use standard kebab-case SVG attributes (`stroke-width`, `stroke-linecap`), not React camelCase (`strokeWidth`).
  - Always include explicit CSS units in `style` objects (`{ marginTop: "2px" }`, never `{ marginTop: 2 }`).

## Vendor Integration (Wails / Tauri / PWAs)

Copy `underreact/src/` into `src/vendor/underreact/` (and optionally `underreact/x/` into `src/vendor/underreact/x/`).

`tsconfig.json` (also read directly by `Bun.build`):
```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "underreact",
    "paths": {
      "underreact/x/context": ["./src/vendor/underreact/x/context.ts"],
      "underreact/x/testing": ["./src/vendor/underreact/x/testing.ts"],
      "underreact/x/icon": ["./src/vendor/underreact/x/icon/lucide.ts"],
      "underreact/x/ui/portal": ["./src/vendor/underreact/x/ui/portal.ts"],
      "underreact/x/ui/dialog": ["./src/vendor/underreact/x/ui/dialog.ts"],
      "underreact/x/ui/tabs": ["./src/vendor/underreact/x/ui/tabs.ts"],
      "underreact/x/ui/select": ["./src/vendor/underreact/x/ui/select.ts"],
      "underreact/x/ui/popover": ["./src/vendor/underreact/x/ui/popover.ts"],
      "underreact/jsx-runtime": ["./src/vendor/underreact/jsx-runtime.ts"],
      "underreact/jsx-dev-runtime": ["./src/vendor/underreact/jsx-dev-runtime.ts"],
      "underreact": ["./src/vendor/underreact/index.ts"]
    }
  }
}
```

`vite.config.ts` (longer subpath aliases MUST come before `"underreact"`):
```ts
resolve: {
  alias: {
    "underreact/x/context": path.resolve(import.meta.dirname, "src/vendor/underreact/x/context.ts"),
    "underreact/x/testing": path.resolve(import.meta.dirname, "src/vendor/underreact/x/testing.ts"),
    "underreact/x/icon": path.resolve(import.meta.dirname, "src/vendor/underreact/x/icon/lucide.ts"),
    "underreact/x/ui/portal": path.resolve(import.meta.dirname, "src/vendor/underreact/x/ui/portal.ts"),
    "underreact/x/ui/dialog": path.resolve(import.meta.dirname, "src/vendor/underreact/x/ui/dialog.ts"),
    "underreact/x/ui/tabs": path.resolve(import.meta.dirname, "src/vendor/underreact/x/ui/tabs.ts"),
    "underreact/x/ui/select": path.resolve(import.meta.dirname, "src/vendor/underreact/x/ui/select.ts"),
    "underreact/x/ui/popover": path.resolve(import.meta.dirname, "src/vendor/underreact/x/ui/popover.ts"),
    "underreact/jsx-dev-runtime": path.resolve(import.meta.dirname, "src/vendor/underreact/jsx-dev-runtime.ts"),
    "underreact/jsx-runtime": path.resolve(import.meta.dirname, "src/vendor/underreact/jsx-runtime.ts"),
    "underreact": path.resolve(import.meta.dirname, "src/vendor/underreact/index.ts"),
  },
}
```
