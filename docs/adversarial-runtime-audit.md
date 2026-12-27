# Adversarial runtime audit

All **24 findings** from the review of `96dafa7` were fixed in `a822da7`. This report records the original failures, the conditions that triggered them, and the behavior protected by the regression suite. It covers a later revision than the [earlier TSX audit](tsx-runtime-audit.md).

| Severity | Findings | Impact |
| --- | --- | --- |
| [High](#high) | 8 | Stale reactive state, runaway or frozen updates, orphaned DOM or requests, and failures escaping error boundaries |
| [Medium](#medium) | 16 | Lifecycle ordering, DOM and form semantics, routing, overlay interactions, and promise settlement |

## Reproduce and verify

The tests use public APIs. Commit `26550e7` added the first 13 Vitest cases and 12 browser scenarios against the unchanged runtime. All failed. H01 has two cases because the same cache defect also broke routing. The fix added two further cases for H03 and H05 and strengthened the M10 assertion.

Run these commands from the repository root after `pnpm install`. The browser runner uses Playwright Chromium or installed Chrome.

```sh
pnpm exec vitest run tests/adversarial.test.tsx
node scripts/adversarial-e2e.mjs
pnpm run verify
```

At `a822da7`, verification passed all 150 Vitest tests, including 15 in this audit, plus the desktop demo E2E suite, 12 browser scenarios, type checks and JSX checks. Firefox and WebKit were not evaluated.

Source ranges below refer to `96dafa7`. For example, inspect H01 with `git show 96dafa7:src/signal.ts | cat -n`. Each finding links to the corresponding regression in the repository. Search by ID if the tests move.

## High

### H01 — First subscription caches an obsolete computed value

`src/signal.ts:275–284, 314–320, 485–492` · [Vitest L12](../tests/adversarial.test.tsx#L12) · [Vitest L25](../tests/adversarial.test.tsx#L25)

**Reproduce.** Watch `computed(() => s.get() * 2)` immediately with `s` initially zero. Set `s` to one in the first callback. The computed still reads zero. In a memory router, navigating from the first page's `ref` similarly changes `currentRoute` while the old pathname and page remain visible.

**Cause and fix.** The write happened before the computed subscribed upstream. Its own version stayed unchanged, so the effect missed the write. The first subscription now validates the cache before enabling the watched fast path. The watcher sees `[0, 2]` and the redirect renders its destination.

### H02 — Throwing watchers evade the cycle limit

`src/signal.ts:115–130, 138–149` · [Vitest L35](../tests/adversarial.test.tsx#L35)

**Reproduce.** Watch a counter, increment it in the callback while it is below 150, then throw on every invocation. Start at one. The counter reached 150 despite the 100-run limit. Keep the explicit stop condition when testing the old runtime.

**Cause and fix.** The exception path skipped run accounting. Failed executions now count toward the limit, so the scheduler reports a cycle even when every callback throws.

### H03 — A cycle freezes unrelated subscribers

`src/signal.ts:104–107, 138–147, 419–430` · [Vitest L46](../tests/adversarial.test.tsx#L46) · [Vitest L179](../tests/adversarial.test.tsx#L179)

**Reproduce.** Have watcher A increment its own source, then write to B on iteration 100. Catch the cycle error and write to B again. B's watcher never fires.

**Cause and fix.** The scheduler abandoned the remaining batch with B marked dirty but no longer queued. It now skips the runaway effect for that flush, drains other work and then throws. It checks whether an effect actually needs to run before enforcing the limit, so a computed that stabilizes on run 100 succeeds.

### H04 — A later row resurrects an earlier row's stale DOM

`src/for.ts:119–135, 170–195` · `src/dom.ts:593–623` · [Vitest L61](../tests/adversarial.test.tsx#L61)

**Reproduce.** Render two keyed rows. The first switches between `<i>old</i>` and `<b>new</b>`. The second row's `ref` enables the new branch. The list shows the old branch. Switching back produces two copies of it.

**Cause and fix.** The first row's detached anchors could not update its saved node array. New rows now share a staging fragment during preparation. Commit reads the live range between each pair of anchors, including changes made by later refs.

### H05 — An abort callback disposes the owner but reload starts another request

`src/context.ts:301–326` · [Vitest L75](../tests/adversarial.test.tsx#L75) · [Vitest L187](../tests/adversarial.test.tsx#L187)

**Reproduce.** Start a pending resource whose abort listener calls `ctx.dispose()`. Call `reload()`. A second request starts with a live abort signal after its owner has been disposed.

**Cause and fix.** Aborting synchronously ran user code after the only disposal check. Reload now reserves its request ID and releases the previous controller before aborting. It rechecks ownership before starting the fetch. A nested reload from the abort listener also retains ownership of the newest request.

### H06 — An old synchronous exception overwrites a newer request

`src/context.ts:314–338` · [Vitest L88](../tests/adversarial.test.tsx#L88)

**Reproduce.** On the second fetch, call `res.reload()` and then throw `Error("old")`. While the third request is pending, the resource reports `loading === false` and the old error.

**Cause and fix.** Only asynchronous completion checked request ownership. Synchronous throws and promise rejections now use the same guarded failure path. The third request stays pending and can publish its result.

### H07 — An initially open Portal loses mount errors

`x/ui/portal.ts:126–140` · `src/error-boundary.ts:88–105` · `src/context.ts:143–154` · [Vitest L105](../tests/adversarial.test.tsx#L105)

**Reproduce.** Put an open Portal inside an ErrorBoundary. Throw from a portal child's `ctx.onMount`. The runtime logs the error and leaves the broken portal visible without rendering the fallback.

**Cause and fix.** The nested mount flushed before the boundary recorded its active context. The boundary now records the attempted subtree before materializing it, so it recognizes the failure, removes the portal and displays the fallback.

### H08 — Opening a Portal later bypasses the boundary

`x/ui/portal.ts:93–140` · `src/context.ts:247–274` · [Vitest L117](../tests/adversarial.test.tsx#L117)

**Reproduce.** Start with a closed Portal inside an ErrorBoundary. Make the Portal's `render` throw, then call `open.set(true)`. The exception escapes the setter and the fallback stays absent.

**Cause and fix.** Delayed rendering ran in a watcher with no error dispatch. Watcher updates now forward errors to the owning boundary. Startup failures still unwind synchronously. The regression also checks scroll unlocking and successful recovery through `reset()`.

## Medium

### M01 — Sibling teardown starts a new component

`src/context.ts:169–200` · `src/dom.ts:576–610, 628–636` · [Vitest L137](../tests/adversarial.test.tsx#L137)

**Reproduce.** Render a hidden conditional branch beside a component whose `defer` enables that branch. Unmount the tree. The new component runs setup with an already aborted context.

**Cause and fix.** Child cleanup ran before the parent stopped its rendering effect. Reactive branches, lists and boundaries now check whether their owner has been disposed before rendering.

### M02 — A sibling ref triggers onMount before attachment

`src/dom.ts:495–499, 615–622, 661–664` · [Vitest L149](../tests/adversarial.test.tsx#L149)

**Reproduce.** In a fragment, let the second sibling's `ref` enable a component in the first sibling. The component's only `onMount` call sees `node.isConnected === false`, so focus or measurement can fail.

**Cause and fix.** A staging fragment satisfied the anchor's parent check. A newly inserted branch now flushes immediately only if its parent context has mounted. Otherwise the parent flushes it after insertion.

### M03 — Parent disposal leaves inert root DOM

`src/dom.ts:641–674` · [Vitest L161](../tests/adversarial.test.tsx#L161)

**Reproduce.** Call `mount(host, <button>stale</button>, parent)`, then `parent.dispose()`. The button remains after its subscriptions and listeners have been removed.

**Cause and fix.** Only the returned unmount function removed root nodes. The root context now owns node removal, so parent disposal and explicit unmount share cleanup.

### M04 — Direct mounting into foreignObject creates SVG children

`src/dom.ts:22–26, 646–647` · [Chrome L16](../tests/adversarial.browser.tsx#L16)

**Reproduce.** Create an SVG `foreignObject` and mount `<div />` directly into it. The child has the SVG namespace instead of being an HTML div.

**Cause and fix.** Root mounting checked the container namespace alone. It now uses the same parent rule as nested rendering, including the HTML transition at `foreignObject`.

### M05 — A same-origin iframe node becomes text

`src/dom.ts:474–482` · [Chrome L22](../tests/adversarial.browser.tsx#L22)

**Reproduce.** Create a span through `iframe.contentDocument.createElement("span")` and mount it in the main document. The host displays `[object HTMLSpanElement]`.

**Cause and fix.** The frame has a different `Node` constructor. A native DOM identity check now recognizes foreign nodes, preserving the original span and handling document fragments by node type.

### M06 — Reused options change a controlled selection

`src/for.ts:170–199` · `src/dom.ts:30–37, 365–371` · [Chrome L30](../tests/adversarial.browser.tsx#L30)

**Reproduce.** Render `<select value="b">` with options from a `For` keyed by index. Change `["a", "b"]` to `["b", "a"]`. The selected value becomes `"a"`.

**Cause and fix.** The list synchronized selection before the reused options applied their new values. Option value updates now resynchronize the owning select, keeping `"b"` selected.

### M07 — Options inserted under optgroup miss the controlled value

`src/dom.ts:30–37` · `src/for.ts:198–199` · [Chrome L39](../tests/adversarial.browser.tsx#L39)

**Reproduce.** Inside a select controlled by `"b"`, populate an optgroup with `["a"]`, then add `"b"`. The browser keeps `"a"` selected.

**Cause and fix.** Synchronization stopped at the immediate parent, which was an optgroup. It now follows option and optgroup parents to the select and reapplies its requested value.

### M08 — Range input initialization depends on prop order

`src/dom.ts:226–238, 314–386` · [Chrome L48](../tests/adversarial.browser.tsx#L48)

**Reproduce.** Mount `<input type="range" value="150" max="200" />`. Chrome reports `100`. Moving `max` before `value` yields `150`.

**Cause and fix.** The browser clamped the assigned value against the default maximum. Input binding now applies the value after the type and constraints.

### M09 — An empty hidden attribute exposes content

`src/jsx-types.ts:365` · `src/dom.ts:249–264` · [Chrome L53](../tests/adversarial.browser.tsx#L53)

**Reproduce.** Mount `<div hidden="">secret</div>`. The resulting div lacks the attribute and displays its text.

**Cause and fix.** The empty string fell through to boolean coercion and removed the attribute. The binding now preserves all supported string forms of `hidden`, including the empty string.

### M10 — A temporary Router changes later navigation

`src/router.ts:116–119, 147–168` · [Chrome L58](../tests/adversarial.browser.tsx#L58)

**Reproduce.** Mount a memory Router, temporarily mount a history Router from the same instance, then unmount the latter. Calling `navigate("/local")` changes the browser URL. A history mount that throws during setup can also overwrite the memory path.

**Cause and fix.** A shared mode variable outlived the mount that assigned it. The latest live mount now determines the mode. Teardown removes its registration and restores the suspended path when the mode changes, including after failed setup.

### M11 — Static Unicode routes miss browser-encoded paths

`src/router.ts:72–94, 128–142` · [Chrome L75](../tests/adversarial.browser.tsx#L75)

**Reproduce.** Register the static history route `/设置` and navigate to it. The browser returns `/%E8%AE%BE%E7%BD%AE` and the router shows the fallback.

**Cause and fix.** The matcher decoded parameters but compared static segments literally. When literals differ it now decodes each segment once after splitting the path, keeping encoded slashes within their original segment.

### M12 — A disabled Select still submits

`x/ui/select.ts:64–79, 126–152, 263–264` · [Chrome L82](../tests/adversarial.browser.tsx#L82)

**Reproduce.** Open a Select on `a`, set its disabled signal to true, then press ArrowDown and Enter. The callback receives `b`.

**Cause and fix.** Only opening checked disabled state. An open menu now watches that state and closes when disabled. Submission also rechecks that the menu is open and enabled.

### M13 — One Enter key submits two Selects

`x/ui/select.ts:120–152, 171–179, 276–281` · [Chrome L93](../tests/adversarial.browser.tsx#L93)

**Reproduce.** Open the first Select with ArrowDown. Move focus to the second trigger without a mouse click, open it with ArrowDown and press Enter. Both callbacks fire.

**Cause and fix.** The first menu never received an outside mousedown. Both document listeners handled the key. Opening a Select now closes the previous menu in the document, and only the active menu handles keyboard input.

### M14 — Escape closes an outer dialog through a protected inner dialog

`x/ui/dialog.ts:78–83` · `x/ui/portal.ts:38–45, 103–106` · [Chrome L107](../tests/adversarial.browser.tsx#L107)

**Reproduce.** Nest a Dialog with `closeOnEscape={false}` inside a dismissible Dialog. Press Escape. Closing the outer dialog also destroys the inner one.

**Cause and fix.** The inner dialog skipped Escape registration, leaving the outer handler on top. The inner dialog now consumes Escape without requesting dismissal.

### M15 — Closing the lower dialog steals focus

`x/ui/portal.ts:98–101, 114–123` · [Chrome L116](../tests/adversarial.browser.tsx#L116)

**Reproduce.** Focus a trigger, open sibling dialogs A and B in order, and focus a button in each as it opens. Close A first. Focus jumps to the background trigger while B remains open.

**Cause and fix.** Each portal independently restored its saved target. A closing lower layer now passes its return target to overlays that depended on it. Focus stays in B until B closes, then returns to the original trigger.

### M16 — A throwing close observer strands a confirmation promise

`x/ui/dialog.ts:117–122` · [Vitest L170](../tests/adversarial.test.tsx#L170)

**Reproduce.** Watch `createConfirm().current` and throw when it returns to null. Call `confirm("delete")`, catch the error from `resolve(true)`, then call `resolve(false)`. The original promise remains pending.

**Cause and fix.** The controller cleared the resolver before notifying observers, then lost it when notification threw. It now settles the promise before publishing the cleared state. The caller can still catch the observer error and await the original result.

## Related material

- [Implementation plan and verification outcome](plan-adversarial-fixes.md)
- [Adversarial review prompt](adversarial-review-prompt.md)
- [Playwright runner](../scripts/adversarial-e2e.mjs)
