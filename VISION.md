# underreact — Mission, Vision & Values

This document is the engineering constitution for `underreact`. When a feature request, API design, or optimization is ambiguous, use these principles to decide what belongs in the project—and what does not.

---

## Mission

Give builders of **client-side apps** (Wails / Tauri desktop apps, PWAs, and local-first web tools) a TypeScript frontend runtime so small, explicit, and readable that you can vendor it, audit every line in one sitting, and maintain your apps for years without framework churn.

## Vision

A boring, timeless, Go-style frontend ecosystem:

- **A rock-solid core (`src/`)**: ~2,000 lines of zero-dependency TypeScript whose API rarely changes and never surprises you.
- **Focused, decoupled extensions (`x/`)**: small, zero-dependency, copy-paste-friendly packages (such as `underreact/x/icon` and `underreact/x/ui/*`) that solve recurring real-world app ergonomics without forcing a monolith or third-party dependency tree.
- **Longevity over hype**: an app written in `underreact` today should still build, debug cleanly in browser DevTools, and be immediately understandable to both humans and AI agents years from now.

---

## Values & Engineering Principles

### 1. Explicit over Implicit
- **No call-stack magic**: Never introduce hidden global state (such as `currentComponent` or `getOwner()`) to smuggle lifecycle ownership. Every lifetime and cancellation boundary is passed explicitly via `ctx: Context`.
- **No `Proxy` reactivity**: Never intercept property reads/writes with `Proxy` to make mutations "magically" reactive. State reads (`sig.get()`) and writes (`sig.set()` / `sig.update()`) must be explicit.
- **No silent failures**: Never swallow exceptions or silently degrade on invalid usage. Return errors explicitly as values (`Resource.err`, boundary fallbacks) and reject invalid patterns at compile time via strict TypeScript types (or static checks like `check-underreact.ts`).

### 2. Orthogonal Minimalism
- **One standard way**: Provide a single idiomatic primitive per concept. Do not add convenience aliases or redundant APIs (no `createStore`, `useState`, or competing reactivity styles).
- **Orthogonal modules**: Each core module owns one job—`signal` owns reactive values, `context` owns lifetimes and cancellation, `dom` owns direct node bindings, `router` owns location state. Solve higher-level problems by composing these primitives rather than bloating any single module.

### 3. Composition over Magic
- **Zero compiler tricks**: Never rely on custom AST transforms, Babel/Vite compiler plugins, `throw Promise` render suspension, or patching native DOM prototypes. Standard TypeScript `jsx: "react-jsx"` is the entire compilation model.
- **1:1 debuggability**: When a developer steps through code in browser DevTools, the execution path must correspond 1:1 to the TypeScript source—no hidden fibers, double-invocation rules, or synthetic wrapper layers.

### 4. Stability over Flashiness
- **Predictability beats micro-benchmarks**: Never trade clarity for obscure bit-twiddling, complex object pools, or fragile micro-optimizations. Leak-free cleanup, glitch-free updates, and deterministic lifecycles always outrank microsecond synthetic benchmark wins.
- **Defensive clarity**: Five extra lines of plain, defensive code (idempotent `dispose()`, cursor-safe input updates, leading-slash normalization, reference-counted scroll locks) are always better than "clever" fragile code.

### 5. Zero-Dependency Core, Opt-In `x/`
- **`src/` stays zero-dependency forever**: Core never takes runtime dependencies.
- **Accept interfaces, not packages**: Extensions in `x/` stay zero-dependency by programming against structural types and native browser APIs (e.g., `IconNode` for `lucide`, native DOM/ARIA for `x/ui/*`), so users can either import via subpath exports or vendor a single file.
- **Heavy integrations live outside**: Any adapter that requires a third-party runtime dependency belongs in a separate repository, never in `underreact`.

---

## Explicit Non-Goals

Knowing what `underreact` will **not** build protects everything it does well:

- **No npm registry distribution (TS-source-only)** — `underreact` is intentionally **never published to npm** (`"private": true`). Consuming source directly via vendoring or a pinned Git commit/tag eliminates npm supply-chain poisoning, account-hijack publishing, and opaque prebuilt bundles.
- **No SSR, hydration, or React Server Components** — `underreact` is built for client-side apps, not SEO/content sites.
- **No Virtual DOM or concurrent time-slicing scheduler** — fine-grained signals update the exact DOM node directly.
- **No custom compiler / DSL** — if standard TypeScript cannot express it cleanly, we redesign the API rather than invent a compiler plugin.
- **No styled component kit or CSS-in-JS runtime** — `x/ui/*` provides headless behavior (`data-state`, WAI-ARIA, keyboard, portal); styling belongs to the application.

---

## Decision Filter (Before Merging Any Change)

Before adding an API to `src/` or `x/`, ask:

1. **Composition check**: Can this be built cleanly in userland or `x/` by composing existing primitives, without touching `src/`?
2. **Explicitness check**: Does it avoid hidden globals, implicit cleanup, `Proxy` traps, and compiler magic?
3. **Auditability check**: Can a developer read the entire implementation and step through it in DevTools in under two minutes?
4. **Dependency check**: Does it keep `package.json` at zero runtime dependencies?

If any answer is "no", stop and redesign.
