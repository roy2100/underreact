# Adversarial runtime fixes

Cover the 24 confirmed failures from the review of 96dafa7 without changing public signatures.

1. Reproduce H01–H08 and M01–M16 on the original runtime. Use bounded cycle probes, Vitest for runtime invariants and Playwright for browser semantics.
2. Validate computed dependencies on first subscription, count failed runs, recover the scheduler after cycles, and guard resource ownership across synchronous callbacks.
3. Keep staged row ranges live. Tie mount callbacks and teardown to context lifecycle. Route portal setup and update errors to the owning boundary.
4. Fix DOM namespace, realm, form binding and routing edge cases. Scope router overrides to live mounts and compare encoded static segments without decoding path separators before splitting.
5. Keep only one Select active per document, preserve modal Escape barriers and focus history, and settle confirmations even if notification throws.
6. Run typecheck, unit, JSX and browser suites. Verify both error paths and recovery.

Risks include changing initial mount order, leaking global overlay registrations, and penalizing large keyed lists. Preserve synchronous updates and avoid whole-tree rescans.
