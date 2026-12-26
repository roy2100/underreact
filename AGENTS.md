# underreact — Agent Usage Guide

`underreact` is a Go-style, zero-magic, zero-VDOM TSX framework. Components run **once** on mount; all reactivity is explicit via `Signal<T>` and all lifecycle cleanup is explicit via `ctx: Context`.

## Core API

- **State (`src/signal.ts`)**:
  - `const count = signal(0)` -> `count.get()`, `count.peek()`, `count.set(1)`, `count.update(n => n + 1)`.
  - `const doubled = computed(() => count.get() * 2)` -> lazy, cached, glitch-free `ReadonlySignal<T>`.
  - `batch(() => { a.set(1); b.set(2); })` -> coalesces synchronous writes.
- **Lifecycle & Async (`src/context.ts`)**:
  - Every component has signature `(props: P, ctx: Context) => JSX.Element`.
  - `ctx.defer(fn)` -> runs cleanup in LIFO order when component/branch unmounts.
  - `ctx.onMount(fn)` -> runs once after the component's DOM nodes are attached to the document (use for `focus()` / layout measurement).
  - `ctx.signal` -> `AbortSignal`, automatically aborted on dispose.
  - `ctx.derive()` / `ctx.dispose()` -> child context cascaded with parent.
  - `ctx.watch(source, (val, onCleanup) => { ... }, { immediate?: boolean })` -> explicit watcher; `onCleanup` runs before re-execution and on dispose.
  - `const res = ctx.resource(sourceOrNull, (val, abortSignal) => fetch(...))` -> exposes `res.loading`, `res.data`, `res.err`, `res.reload()`. Auto-aborts previous in-flight request on source change or dispose.
- **DOM, List & Routing**:
  - `mount(container, App)` or `mount(container, <App />)` -> returns `unmount()`.
  - `<For each={items} key={(it) => it.id}>{(item, itemCtx) => <Row item={item} />}</For>` -> `item` is a `ReadonlySignal<T>` updated in place when the same key changes; DOM nodes are reused and removed `itemCtx` is disposed.
  - `<ErrorBoundary fallback={(err, reset) => ...}>{children}</ErrorBoundary>` -> isolates synchronous render crashes per panel, disposes partial `ctx`, and recovers via `reset()`.
  - `<Router routes={[{ path: "/notes/:id", component: NoteView }]} fallback={NotFound} />`, `navigate("/notes/1")`, `currentRoute`, or isolated `createRouter({ mode })`.

## Reactive Binding Rules (CRITICAL)

1. **Direct Signal**: `<div>{count}</div>`, `<input value={query} />` -> fine-grained reactive update.
2. **Thunk**: `<div>{() => count.get() * 2}</div>`, `{() => show.get() ? <A /> : <B />}` -> reactive; switching branches disposes old `ctx` before mounting new branch.
3. **Plain value**: `<div>{label}</div>` -> static, written once.

## Anti-Patterns (DO NOT DO)

- **NEVER call `.get()` directly at top level of JSX**:
  - Bad: `<div>{count.get()}</div>` (evaluates once, never updates!)
  - Good: `<div>{count}</div>` or `<div>{() => count.get() * 2}</div>`
  - Run `pnpm run check:jsx` (`node scripts/check-underreact.ts <dir>`) to catch mistakes.
- **NEVER use React hooks or implicit cleanup** (`useState`, `useEffect`, `onCleanup`). Use `signal()` and `ctx.watch()` / `ctx.defer()`.
- **NEVER forget `ctx.defer`** when attaching `window` / `document` listeners or `setInterval`.
- **NEVER rely on `Proxy` or mutating objects in place**: always call `sig.set(next)` / `sig.update(...)` with a new reference.
- **NEVER assume React DOM quirks**:
  - Use `onInput` for text `<input>` / `<textarea>` live updates (`onChange` is for checkboxes / `<select>`).
  - Use standard kebab-case SVG attributes (`stroke-width`, `stroke-linecap`), not React camelCase (`strokeWidth`).
  - Always include explicit CSS units in `style` objects (`{ marginTop: "2px" }`, never `{ marginTop: 2 }`).

## Vendor Integration (Wails / Tauri)

Copy `underreact/src/` into `src/vendor/underreact/`.

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "underreact",
    "paths": {
      "underreact": ["./src/vendor/underreact/index.ts"],
      "underreact/jsx-runtime": ["./src/vendor/underreact/jsx-runtime.ts"],
      "underreact/jsx-dev-runtime": ["./src/vendor/underreact/jsx-dev-runtime.ts"]
    }
  }
}
```

`vite.config.ts` (longer subpath aliases MUST come before `"underreact"`):
```ts
resolve: {
  alias: {
    "underreact/jsx-dev-runtime": path.resolve(import.meta.dirname, "src/vendor/underreact/jsx-dev-runtime.ts"),
    "underreact/jsx-runtime": path.resolve(import.meta.dirname, "src/vendor/underreact/jsx-runtime.ts"),
    "underreact": path.resolve(import.meta.dirname, "src/vendor/underreact/index.ts"),
  },
}
```
