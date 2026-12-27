# Mini Airtable

Build a standalone example with existing Vite and TSX support. Keep 100 stable rows with per-field signals, computed totals and a shared sum. Use native editors and keep numeric drafts separate from formatted values to preserve caret and composition. Store one before/after field change per commit, capped at 50. Swap the table and keyed board through a reactive branch.

1. Implement the shared store, history and views.
2. Wire the example into existing checks and verify in a browser.
3. Check focus and composition, row identity, totals, cross-view moves and history branching.

The counter measures row mounts only. Numeric inputs need to tolerate empty drafts and normalize on blur.

## Outcome

Shipped three TS/TSX files plus HTML and CSS. The board shares App.tsx and both views share a fixed footer. Reused the root TypeScript settings and added the example to JSX checks. Chrome verified all 100 row identities, input focus, simulated IME, totals, board moves, cross-view history, 21 consecutive undos and redo invalidation. The Vite production build passed. If this becomes a regression benchmark, retain the browser identity assertions in CI.
