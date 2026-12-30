# underreact — Agent Usage Guide

`underreact` is a Go-style, zero-magic, zero-VDOM TSX framework. Components run **once** on mount; all reactivity is explicit via `Signal<T>` and all lifecycle cleanup is explicit via `ctx: Context`.

## Documentation Map (Single Source of Truth)

The detailed usage guides live directly inside `src/` and `x/` so they travel automatically when vendored into host apps:

- **[`src/AGENTS.md`](./src/AGENTS.md)** — Core API (`signal`, `ctx`, `mount`, `<For>`, `<ErrorBoundary>`, `<Router>`), Reactive Binding Rules, and Anti-Patterns. **Read this before writing or modifying any `.tsx` code.**
- **[`x/AGENTS.md`](./x/AGENTS.md)** — Official zero-dependency extensions (`underreact/x/context`, `testing`, `icon`, `ui/*`).

## Repo Verification (Developing `underreact` itself)

- `pnpm run verify` — runs `typecheck`, `test`, `check:jsx`, and `test:e2e`.
- `pnpm run check:jsx` — runs `scripts/check-underreact.ts` across `src`, `x`, `tests`, `examples`, and `site`.

## Core Design Guardrails (Developing `underreact` itself)

- **Guard orthogonality over "helpful" coupling**: If a small feature starts demanding new internal state flags or leaking into unrelated core modules (`dom.ts`, `for.ts`, `error-boundary.ts`) to patch edge combinations, stop patching and reconsider the boundary. Prefer two small orthogonal primitives composed explicitly (e.g. `ctx.onMount` + `ctx.watch(..., { flush: "post" })`) over one coupled state machine.
- **Treat review churn as a complexity signal**: When human or AI code review repeatedly uncovers new state-interaction bugs in a small change, simplify the design rather than piling on guards. Fix genuine algorithmic or correctness defects (e.g. O(n²) queue scans), and push back on contrived edge cases that bloat core simplicity.
- **Ground core API additions in real downstream usage**: Before adding a core primitive, check real apps for recurring workarounds (e.g. repeated `queueMicrotask` / `setTimeout` shims) rather than guessing from demos.

## Vendor Integration (Wails / Tauri / PWAs)

1. **Core**: Copy `underreact/src/` into `src/vendor/underreact/` (includes `AGENTS.md` automatically; `src/index.ts` carries a `// underreact vX.Y.Z` version header). To sync updates into existing vendored apps in one command, run `./scripts/sync-vendor.sh <app-dir> [...]` from this repo.
2. **Extensions (optional)**: Copy `underreact/x/` into `src/vendor/underreact/x/` (includes `x/AGENTS.md` automatically; you can omit `*.test.tsx`).
3. **Static Checker (optional, recommended)**: Copy `scripts/check-underreact.ts` into your project's `scripts/check-underreact.ts` — keep it outside browser `src/` so browser-only `tsconfig.json` does not complain about `@types/node`. Requires Node 22.6+ (or Bun) and `oxc-parser` (`pnpm add -D oxc-parser`, completely decoupled from your TypeScript version, including TS 6 / TS 7 `tsgo`). Add to `package.json`:
   ```json
   {
     "scripts": {
       "check:jsx": "node scripts/check-underreact.ts src"
     }
   }
   ```
   *(If your host repo runs a formatter like `oxfmt` or `prettier`, add `"**/vendor/**"` and `"**/scripts/check-underreact.ts"` to `ignorePatterns` / `.prettierignore` so vendored files stay byte-identical to upstream.)*
4. **Host Project `AGENTS.md` / `CLAUDE.md`**: Most coding agents only auto-load nested `AGENTS.md` files when editing files inside that folder. Add these lines to your project's root `AGENTS.md` (or `CLAUDE.md`) so your agent reads the vendored guides when writing app code:
   ```markdown
   ## UI Framework (`underreact`)
   This project uses vendored `underreact`. Read `src/vendor/underreact/AGENTS.md` (and `src/vendor/underreact/x/AGENTS.md` if present) before writing or modifying `.tsx` files. Run `pnpm run check:jsx` after editing `.tsx` files.
   ```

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
