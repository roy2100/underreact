# Adversarial Code Review Prompt

Use this prompt after implementing a feature, refactor, or performance optimization to actively hunt for subtle bugs that unit tests written alongside the implementation tend to miss.

---

## Prompt

```text
Act as an adversarial (red-team) code reviewer for this codebase.
Your goal is NOT to confirm that the happy path works—assume the happy path already passes.
Your goal is to break the implementation using legal public APIs, cross-feature interactions, and hostile timing/ordering.

Focus your audit on these 4 attack vectors:

1. Abstraction Seams & Broken Chains (Islands)
   - Inspect every place where a module creates a new root, context, host DOM tree, or module-level global state (e.g., portals, routers, caches, global listeners).
   - Ask: Does this break parent/child propagation (dependency injection, error boundaries, disposal cascades, SVG namespaces)?
   - Ask: What happens when two instances coexist on the same page, or when setup throws halfway through?

2. Hostile Counterexamples Against Every Condition (`if` / regex / allowlist)
   - For every prefix check, type guard, `instanceof`, allowlist, or branch, construct two counterexamples:
     (a) Something that should NOT match but slips in (e.g., `online={() => ...}` matching `key.startsWith("on")`).
     (b) Something that SHOULD match but falls through into the wrong branch (e.g., a `Signal` passed where only `typeof === "function"` is checked).

3. State Write-Site Conflicts (Silent Overwrites)
   - Pick each key piece of state (signals, indices, flags, refs) and trace EVERY write site across initialization, mount, update, and teardown.
   - Look for mount/sync hooks that silently overwrite explicit caller-supplied initial options, or teardown hooks that mutate state while another lifecycle is in progress.

4. Mid-Flight Interference (Re-entrancy & Async Mutation)
   - Skip polite "open -> act -> close" flows. For every stateful or async mechanism, force three hostile scenarios:
     (a) While state A is open/in-flight, mutate external props/signals B (e.g., options shrinking, value changing, route changing).
     (b) While state A is mid-execution (inside `ref`, `onMount`, `watch`, `defer`, `batch`), mutate the same signal, throw an error, or dispose the context.
     (c) Nest the component inside itself or inside another overlay/boundary and unwind them out of order.

Output format:
- Report ONLY concrete, reproducible bugs or high-impact defects—no style nits, no speculative "maybe" issues.
- For each finding, include:
  1. Severity (High / Medium)
  2. Exact file path and line range
  3. Root cause in 1–2 sentences
  4. Minimal reproduction scenario (what the caller does -> what breaks)
- If you find real bugs, offer to write failing regression tests first, then fix them.
```
