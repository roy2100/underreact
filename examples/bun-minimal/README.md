# underreact — Zero-Dependency Bun Example

A minimal `underreact` app built, served, typechecked, and tested with **native Bun only** — zero `node_modules`, no Vite, no Vitest, no `tsc`, no bundler plugins.

## Commands

```bash
cd examples/bun-minimal

# Dev server with HMR (native Bun HTML entrypoint)
bun run dev

# Type check (native Bun multi-core checker, requires Bun 1.5+)
bun check

# Production bundle into ./dist (HTML + minified JS + CSS)
bun run build

# Unit tests (native bun:test)
bun test

# Run typecheck + test + build together
bun run verify
```

## Standalone Usage

In this repo, `tsconfig.json` maps `underreact` to `../../src/`. To make this folder completely standalone:

1. Copy `underreact/src/` into `./src/vendor/underreact/`.
2. Update `paths` in `tsconfig.json` from `../../src/...` to `./src/vendor/underreact/...`.
3. Run `bun run dev`, `bun run build`, or `bun test` without running `bun install`.
