# Adversarial runtime fixes

Cover the 24 confirmed failures from the review of 96dafa7 without changing public signatures.

1. Reproduce H01–H08 and M01–M16 on the original runtime. Use bounded cycle probes, Vitest for runtime invariants and Playwright for browser semantics.
2. Validate computed dependencies on first subscription, count failed runs, recover the scheduler after cycles, and guard resource ownership across synchronous callbacks.
3. Keep staged row ranges live. Tie mount callbacks and teardown to context lifecycle. Route portal setup and update errors to the owning boundary.
4. Fix DOM namespace, realm, form binding and routing edge cases. Scope router overrides to live mounts and compare encoded static segments without decoding path separators before splitting.
5. Keep only one Select active per document, preserve modal Escape barriers and focus history, and settle confirmations even if notification throws.
6. Run typecheck, unit, JSX and browser suites. Verify both error paths and recovery.

Risks include changing initial mount order, leaking global overlay registrations, and penalizing large keyed lists. Preserve synchronous updates and avoid whole-tree rescans.

## Outcome

- Baseline commit 26550e7 reproduced all 24 findings on 96dafa7. All 13 new Vitest cases and 12 Chromium scenarios failed before implementation changes.
- Fixed first-subscription validation, scheduler recovery, resource ownership, confirmation settlement, DOM range staging, mount timing and disposal, portal error propagation, DOM bindings, router overrides, and overlay interaction. Public signatures are unchanged.
- Watcher update errors now reach the owning boundary. Synchronous startup failures still propagate to the caller for rollback. A router's latest live mount controls navigation and a temporary mode switch restores the suspended path on teardown.
- Added two more unit cases for stabilization at the cycle limit and reload inside abort. Extended the failed router mount check to verify path restoration. The browser suite runs as part of test:e2e using an isolated page per scenario.
- Follow-up: measure staged row insertion with the Airtable benchmark and run the browser scenarios on Firefox and WebKit.
- Final pnpm run verify passed across all typecheck targets, 150 Vitest tests, the JSX checker, the desktop demo E2E suite and all 12 Chromium scenarios.
