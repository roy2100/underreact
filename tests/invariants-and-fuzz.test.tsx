import { describe, expect, it } from "vitest";
import {
  ErrorBoundary,
  For,
  batch,
  computed,
  createRouter,
  mount,
  signal,
  type Context,
} from "../src/index";
import { createContextKey, inject, provide } from "../x/context";
import { Dialog } from "../x/ui/dialog";
import { Select, type SelectOption } from "../x/ui/select";

interface FuzzRow {
  id: number;
  label: string;
  flag: boolean;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe("invariants, fuzzing, and DOM edge cases", () => {
  it("preserves DOM order, node identity, and cleanup across <For> permutation matrix with Fragment rows", () => {
    const container = document.createElement("div");
    const list = signal<number[]>([1, 2, 3, 4, 5]);
    const activeKeys = new Set<number>();
    const disposedKeys: number[] = [];
    const spanByKey = new Map<number, HTMLSpanElement>();

    const unmount = mount(container, () => (
      <div class="list">
        <For each={list} key={(n) => n}>
          {(item, itemCtx) => {
            const id = item.peek();
            activeKeys.add(id);
            itemCtx.defer(() => {
              activeKeys.delete(id);
              disposedKeys.push(id);
            });
            return (
              <>
                <span
                  data-k={String(id)}
                  ref={(el) => {
                    spanByKey.set(id, el as HTMLSpanElement);
                  }}
                >
                  {() => `s:${item.get()}`}
                </span>
                <em>{() => `e:${item.get()}`}</em>
              </>
            );
          }}
        </For>
      </div>
    ));

    const assertState = (expected: number[], reusedKeys: number[] = []) => {
      const root = container.querySelector(".list")!;
      const tokens = Array.from(root.children).map((el) => el.textContent);
      const expectedTokens = expected.flatMap((n) => [`s:${n}`, `e:${n}`]);
      expect(tokens).toEqual(expectedTokens);
      expect(Array.from(activeKeys).sort((a, b) => a - b)).toEqual(
        [...expected].sort((a, b) => a - b),
      );
      for (const k of reusedKeys) {
        const el = root.querySelector(`span[data-k="${k}"]`);
        expect(el).toBe(spanByKey.get(k));
      }
    };

    assertState([1, 2, 3, 4, 5]);

    // Reverse
    list.set([5, 4, 3, 2, 1]);
    assertState([5, 4, 3, 2, 1], [1, 2, 3, 4, 5]);

    // Swap first and last
    list.set([1, 4, 3, 2, 5]);
    assertState([1, 4, 3, 2, 5], [1, 2, 3, 4, 5]);

    // Rotate
    list.set([3, 2, 5, 1, 4]);
    assertState([3, 2, 5, 1, 4], [1, 2, 3, 4, 5]);

    // Clear all
    list.set([]);
    assertState([]);
    expect(disposedKeys.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    disposedKeys.length = 0;

    // Repopulate, prepend, and remove middle
    list.set([10, 20]);
    assertState([10, 20]);
    list.set([0, 10, 20]);
    assertState([0, 10, 20], [10, 20]);
    list.set([0, 20]);
    assertState([0, 20], [0, 20]);
    expect(disposedKeys).toEqual([10]);

    unmount();
    expect(activeKeys.size).toBe(0);
  });

  it("maintains <For> invariants across 200 deterministic fuzz operations with nested reactive branches", () => {
    const container = document.createElement("div");
    const rng = createRng(0x20261228);
    let nextId = 1;

    const makeRow = (): FuzzRow => ({
      id: nextId++,
      label: `r${nextId}`,
      flag: rng() > 0.5,
    });

    let model: FuzzRow[] = Array.from({ length: 6 }, () => makeRow());
    const rowsSig = signal<FuzzRow[]>(model);
    const activeIds = new Set<number>();
    const nodeById = new Map<number, HTMLLIElement>();

    const unmount = mount(container, () => (
      <ul>
        <For each={rowsSig} key={(r) => r.id}>
          {(item, itemCtx) => {
            const id = item.peek().id;
            activeIds.add(id);
            itemCtx.defer(() => {
              activeIds.delete(id);
              nodeById.delete(id);
            });
            return (
              <li
                data-id={String(id)}
                ref={(el) => {
                  nodeById.set(id, el as HTMLLIElement);
                }}
              >
                {() => item.get().label}:
                {() => (item.get().flag ? <b>on</b> : <i>off</i>)}
              </li>
            );
          }}
        </For>
      </ul>
    ));

    const verify = (prevIds: Set<number>, prevNodes: Map<number, HTMLLIElement>) => {
      const lis = Array.from(container.querySelectorAll("li"));
      expect(lis.length).toBe(model.length);
      expect(activeIds.size).toBe(model.length);

      for (let i = 0; i < model.length; i += 1) {
        const row = model[i];
        const li = lis[i];
        expect(li.getAttribute("data-id")).toBe(String(row.id));
        expect(li.textContent).toBe(`${row.label}:${row.flag ? "on" : "off"}`);
        expect(activeIds.has(row.id)).toBe(true);
        if (prevIds.has(row.id)) {
          expect(li).toBe(prevNodes.get(row.id));
        }
      }
    };

    for (let step = 0; step < 200; step += 1) {
      const prevIds = new Set(model.map((r) => r.id));
      const prevNodes = new Map(nodeById);
      const op = Math.floor(rng() * 6);
      const next = model.slice();

      if (op === 0 && next.length < 15) {
        // Insert at random index
        const idx = Math.floor(rng() * (next.length + 1));
        next.splice(idx, 0, makeRow());
      } else if (op === 1 && next.length > 0) {
        // Remove at random index
        const idx = Math.floor(rng() * next.length);
        next.splice(idx, 1);
      } else if (op === 2 && next.length >= 2) {
        // Swap two items
        const i = Math.floor(rng() * next.length);
        const j = Math.floor(rng() * next.length);
        [next[i], next[j]] = [next[j], next[i]];
      } else if (op === 3 && next.length >= 2) {
        // Fisher-Yates shuffle
        for (let i = next.length - 1; i > 0; i -= 1) {
          const j = Math.floor(rng() * (i + 1));
          [next[i], next[j]] = [next[j], next[i]];
        }
      } else if (op === 4 && next.length > 0) {
        // Update payload and flip nested branch flag
        const idx = Math.floor(rng() * next.length);
        const cur = next[idx];
        next[idx] = { ...cur, label: `${cur.label}!`, flag: !cur.flag };
      } else {
        // Clear or refill
        if (next.length > 0 && rng() > 0.5) {
          next.length = 0;
        } else {
          next.push(makeRow(), makeRow());
        }
      }

      model = next;
      rowsSig.set(model);
      verify(prevIds, prevNodes);
    }

    unmount();
    expect(activeIds.size).toBe(0);
  });

  it("recovers reactive batching cleanly when a nested batch() throws", () => {
    const container = document.createElement("div");
    const a = signal(0);
    const b = signal(0);
    const c = signal(0);
    const seen: string[] = [];

    const unmount = mount(container, (_props, ctx) => {
      ctx.watch(
        () => `${a.get()},${b.get()},${c.get()}`,
        (val) => seen.push(val),
        { immediate: true },
      );
      return <div>{() => `${a.get()},${b.get()},${c.get()}`}</div>;
    });

    expect(seen).toEqual(["0,0,0"]);

    expect(() => {
      batch(() => {
        a.set(1);
        batch(() => {
          b.set(2);
          throw new Error("nested-batch-boom");
        });
      });
    }).toThrow("nested-batch-boom");

    // Batch depth must have unwound so subsequent updates flush immediately.
    c.set(3);
    expect(container.textContent).toBe("1,2,3");
    expect(seen[seen.length - 1]).toBe("1,2,3");

    unmount();
  });

  it("releases stale upstream subscriptions on dynamic branch switch and repeated mount/unmount cycles", () => {
    const cond = signal(true);
    const a = signal(1);
    const b = signal(10);
    let computedRuns = 0;

    const derived = computed(() => {
      computedRuns += 1;
      return cond.get() ? a.get() : b.get();
    });

    const container = document.createElement("div");
    const unmountDerived = mount(container, () => <span>{derived}</span>);
    expect(container.textContent).toBe("1");
    expect(computedRuns).toBe(1);

    // Switch to `b`; updates to `a` must no longer re-evaluate `derived`.
    cond.set(false);
    expect(container.textContent).toBe("10");
    expect(computedRuns).toBe(2);

    a.set(2);
    a.set(3);
    expect(computedRuns).toBe(2);

    b.set(20);
    expect(container.textContent).toBe("20");
    expect(computedRuns).toBe(3);
    unmountDerived();

    // Repeatedly subscribe and dispose short-lived branches against a long-lived global signal.
    const globalSig = signal(0);
    const toggle = signal(false);
    let liveTicks = 0;
    let disposedCount = 0;

    const Leaf = (_props: Record<string, never>, ctx: Context) => {
      ctx.watch(globalSig, () => {
        liveTicks += 1;
      });
      ctx.defer(() => {
        disposedCount += 1;
      });
      return <span>{globalSig}</span>;
    };

    const unmountLoop = mount(container, () => (
      <div>{() => (toggle.get() ? <Leaf /> : null)}</div>
    ));

    for (let i = 0; i < 200; i += 1) {
      toggle.set(true);
      toggle.set(false);
    }
    expect(disposedCount).toBe(200);

    // With no active Leaf, updating globalSig must not fire any ghost watcher.
    globalSig.set(1);
    expect(liveTicks).toBe(0);

    // With exactly one active Leaf, updating globalSig fires exactly once.
    toggle.set(true);
    globalSig.set(2);
    expect(liveTicks).toBe(1);

    unmountLoop();
    expect(disposedCount).toBe(201);
  });

  it("handles innerHTML updates, reactive checkbox checked, and falsy numeric value={0}", () => {
    const container = document.createElement("div");
    const html = signal<string | undefined>("<strong>hello</strong>");
    const checked = signal(false);
    const numVal = signal<number | string | undefined>(0);

    const unmount = mount(container, () => (
      <div>
        <div class="raw" innerHTML={html} />
        <input class="chk" type="checkbox" checked={checked} />
        <input class="num" value={numVal} />
      </div>
    ));

    const raw = container.querySelector(".raw") as HTMLDivElement;
    const chk = container.querySelector(".chk") as HTMLInputElement;
    const num = container.querySelector(".num") as HTMLInputElement;

    expect(raw.innerHTML).toBe("<strong>hello</strong>");
    html.set("<em>world</em>");
    expect(raw.innerHTML).toBe("<em>world</em>");
    html.set(undefined);
    expect(raw.innerHTML).toBe("");

    expect(chk.checked).toBe(false);
    checked.set(true);
    expect(chk.checked).toBe(true);
    checked.set(false);
    expect(chk.checked).toBe(false);

    expect(num.value).toBe("0");
    numVal.set("");
    expect(num.value).toBe("");
    numVal.set(0);
    expect(num.value).toBe("0");
    numVal.set(undefined);
    expect(num.value).toBe("");

    unmount();
  });

  it("recovers from repeated crashes across multiple ErrorBoundary reset() cycles", () => {
    const container = document.createElement("div");
    const shouldCrash = signal(true);
    let resetFn: (() => void) | null = null;

    const Flaky = () => {
      return (
        <div>
          {() => {
            if (shouldCrash.get()) {
              throw new Error("boom");
            }
            return "ok";
          }}
        </div>
      );
    };

    const unmount = mount(container, () => (
      <ErrorBoundary
        fallback={(err, reset) => {
          resetFn = reset;
          return <span class="err">{err instanceof Error ? err.message : String(err)}</span>;
        }}
      >
        <Flaky />
      </ErrorBoundary>
    ));

    // First crash -> recover
    expect(container.querySelector(".err")?.textContent).toBe("boom");
    shouldCrash.set(false);
    resetFn!();
    expect(container.textContent).toBe("ok");

    // Second crash -> recover again
    shouldCrash.set(true);
    expect(container.querySelector(".err")?.textContent).toBe("boom");
    shouldCrash.set(false);
    resetFn!();
    expect(container.textContent).toBe("ok");

    unmount();
  });

  it("switches radio inputs within the same name group reactively", () => {
    const container = document.createElement("div");
    const choice = signal<"a" | "b" | "c">("a");

    const unmount = mount(container, () => (
      <form>
        {(["a", "b", "c"] as const).map((opt) => (
          <input
            type="radio"
            name="plan"
            value={opt}
            checked={() => choice.get() === opt}
            onChange={() => choice.set(opt)}
          />
        ))}
      </form>
    ));

    const radios = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    expect(radios.map((r) => r.checked)).toEqual([true, false, false]);

    choice.set("b");
    expect(radios.map((r) => r.checked)).toEqual([false, true, false]);

    radios[2].checked = true;
    radios[2].dispatchEvent(new Event("change", { bubbles: true }));
    expect(choice.get()).toBe("c");
    expect(radios.map((r) => r.checked)).toEqual([false, false, true]);

    unmount();
  });

  it("does not swallow event handler errors or async rejections inside ErrorBoundary", async () => {
    const container = document.createElement("div");
    let fallbackCalls = 0;

    const unmount = mount(container, () => (
      <ErrorBoundary
        fallback={() => {
          fallbackCalls += 1;
          return <span class="fb">caught</span>;
        }}
      >
        <button
          class="trigger"
          onClick={() => {
            throw new Error("event-handler-boom");
          }}
        >
          ok
        </button>
      </ErrorBoundary>
    ));

    const btn = container.querySelector(".trigger") as HTMLButtonElement;
    // Dispatching an event whose listener throws must not trip ErrorBoundary fallback.
    const onWindowError = (e: Event) => e.preventDefault();
    window.addEventListener("error", onWindowError);
    try {
      btn.click();
    } catch {
      // Some DOM environments rethrow synchronously; either way ErrorBoundary must stay un-tripped.
    } finally {
      window.removeEventListener("error", onWindowError);
    }

    expect(fallbackCalls).toBe(0);
    expect(container.querySelector(".trigger")?.textContent).toBe("ok");

    // Rejected promises are outside synchronous render/onMount and must not trip ErrorBoundary.
    await expect(Promise.reject(new Error("async-boom"))).rejects.toThrow("async-boom");
    expect(fallbackCalls).toBe(0);

    unmount();
  });

  it("discards stale resolves and rejects when ctx.resource source changes interleave with reload()", async () => {
    const container = document.createElement("div");
    const id = signal(1);
    const pending: Array<{
      key: string;
      signal: AbortSignal;
      resolve: (v: string) => void;
      reject: (e: unknown) => void;
    }> = [];

    let resHandle!: ReturnType<Context["resource"]>;
    const unmount = mount(container, (_props, ctx) => {
      resHandle = ctx.resource(id, (val, abortSignal) => {
        return new Promise<string>((resolve, reject) => {
          pending.push({
            key: `${val}#${pending.length + 1}`,
            signal: abortSignal,
            resolve,
            reject,
          });
        });
      });
      return (
        <div>
          {() => (resHandle.loading.get() ? "loading" : String(resHandle.data.get() ?? "empty"))}
        </div>
      );
    });

    // Req #1 (id=1)
    expect(pending.length).toBe(1);
    expect(resHandle.loading.get()).toBe(true);

    // Interleave reload() -> Req #2 (id=1), then source change -> Req #3 (id=2), then reload() -> Req #4 (id=2)
    resHandle.reload();
    id.set(2);
    resHandle.reload();

    expect(pending.length).toBe(4);
    expect(pending[0].signal.aborted).toBe(true);
    expect(pending[1].signal.aborted).toBe(true);
    expect(pending[2].signal.aborted).toBe(true);
    expect(pending[3].signal.aborted).toBe(false);
    expect(resHandle.loading.get()).toBe(true);

    // Stale requests settle out of order (both resolve and reject) — must be ignored and keep loading=true
    pending[0].resolve("stale-1");
    pending[1].reject(new Error("stale-err-2"));
    pending[2].resolve("stale-3");
    await Promise.resolve();
    await Promise.resolve();

    expect(resHandle.loading.get()).toBe(true);
    expect(resHandle.data.get()).toBeUndefined();
    expect(resHandle.err.get()).toBeUndefined();

    // Only the latest request settles state
    pending[3].resolve("fresh-4");
    await Promise.resolve();
    expect(resHandle.loading.get()).toBe(false);
    expect(resHandle.data.get()).toBe("fresh-4");
    expect(resHandle.err.get()).toBeUndefined();
    expect(container.textContent).toBe("fresh-4");

    unmount();
  });

  it("allows GC to reclaim unmounted DOM nodes and computed observers subscribed to a long-lived signal", async () => {
    const globalSig = signal(0);
    const show = signal(true);
    const container = document.createElement("div");

    let nodeRef!: WeakRef<HTMLSpanElement>;
    let computedRef!: WeakRef<object>;

    const EphemeralBranch = () => {
      const localComputed = computed(() => globalSig.get() * 2);
      computedRef = new WeakRef(localComputed);
      return (
        <span
          ref={(el) => {
            nodeRef = new WeakRef(el as HTMLSpanElement);
          }}
        >
          {localComputed}
        </span>
      );
    };

    const unmount = mount(container, () => (
      <div>{() => (show.get() ? <EphemeralBranch /> : null)}</div>
    ));

    expect(container.textContent).toBe("0");
    expect(nodeRef.deref()).toBeDefined();
    expect(computedRef.deref()).toBeDefined();

    // Unmount the dynamic branch while globalSig stays alive.
    show.set(false);
    expect(container.textContent).toBe("");

    const forceGc =
      (globalThis as { Bun?: { gc?: (sync?: boolean) => void } }).Bun?.gc ??
      (globalThis as { gc?: () => void }).gc;

    if (typeof forceGc === "function") {
      // Allow microtasks to drain, then force synchronous GC cycles.
      await new Promise((r) => setTimeout(r, 0));
      for (let i = 0; i < 3; i += 1) {
        forceGc(true);
      }
      expect(computedRef.deref()).toBeUndefined();
      expect(nodeRef.deref()).toBeUndefined();
    } else {
      // Fallback when runtime does not expose gc(): verify globalSig updates are harmless.
      globalSig.set(42);
      expect(container.textContent).toBe("");
    }

    unmount();
  });

  it("preserves ctx.parent across Portal/Dialog for x/context inject() and outer ErrorBoundary", () => {
    const ThemeKey = createContextKey<string>("theme");
    const container = document.createElement("div");
    const open = signal(true);
    const explode = signal(false);

    const DialogBody = (_props: Record<string, never>, ctx: Context) => {
      const theme = inject(ctx, ThemeKey);
      return (
        <div class="portal-body">
          {() => {
            if (explode.get()) throw new Error("portal-update-boom");
            return `theme:${theme}`;
          }}
        </div>
      );
    };

    const App = (_props: Record<string, never>, ctx: Context) => {
      provide(ctx, ThemeKey, "dark");
      return (
        <ErrorBoundary fallback={(err) => <span class="outer-fb">{err.message}</span>}>
          <Dialog open={open} onClose={() => open.set(false)} aria-label="Ctx Dialog">
            <DialogBody />
          </Dialog>
        </ErrorBoundary>
      );
    };

    const unmount = mount(container, App);
    expect(document.body.querySelector(".portal-body")?.textContent).toBe("theme:dark");

    // Update-time error inside Portal must bubble through ctx.parent to outer ErrorBoundary.
    explode.set(true);
    expect(container.querySelector(".outer-fb")?.textContent).toBe("portal-update-boom");

    unmount();
  });

  it("distinguishes camelCase on* event handlers from non-event attrs and supports Signal event handlers", () => {
    const container = document.createElement("div");
    const onlineState = signal("yes");
    const clicks: string[] = [];
    const handlerSig = signal<() => void>(() => clicks.push("first"));

    const unmount = mount(container, () => (
      <div
        class="evt-target"
        {...({
          online: () => onlineState.get(),
          onClick: handlerSig,
        } as Record<string, unknown>)}
      />
    ));

    const el = container.querySelector(".evt-target") as HTMLDivElement;
    // Lowercase `online` thunk must bind as a reactive attribute, not addEventListener("line").
    expect(el.getAttribute("online")).toBe("yes");
    onlineState.set("no");
    expect(el.getAttribute("online")).toBe("no");

    // Signal `onClick` must bind dynamically and never stringify the function into an HTML attribute.
    expect(el.getAttribute("onClick")).toBeNull();
    expect(el.getAttribute("onclick")).toBeNull();
    el.click();
    expect(clicks).toEqual(["first"]);

    handlerSig.set(() => clicks.push("second"));
    el.click();
    expect(clicks).toEqual(["first", "second"]);

    unmount();
  });

  it("preserves explicit initialPath on createRouter() in hash and history modes", () => {
    const container = document.createElement("div");
    window.history.replaceState(null, "", "/");

    const hashRouter = createRouter({ mode: "hash", initialPath: "/settings" });
    const unmountHash = mount(container, () => (
      <hashRouter.Router
        routes={[
          { path: "/", component: () => <span>home</span> },
          { path: "/settings", component: () => <span>settings</span> },
        ]}
      />
    ));
    expect(container.textContent).toBe("settings");
    expect(hashRouter.pathname.get()).toBe("/settings");
    unmountHash();

    const historyRouter = createRouter({ mode: "history", initialPath: "/profile" });
    const unmountHistory = mount(container, () => (
      <historyRouter.Router
        routes={[
          { path: "/", component: () => <span>home</span> },
          { path: "/profile", component: () => <span>profile</span> },
        ]}
      />
    ));
    expect(container.textContent).toBe("profile");
    expect(historyRouter.pathname.get()).toBe("/profile");
    unmountHistory();
  });

  it("keeps Select option DOM nodes intact on value change and clamps highlight when options shrink while open", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const value = signal("a");
    const options = signal<SelectOption<string>[]>([
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
      { value: "c", label: "Gamma" },
    ]);

    const unmount = mount(container, () => (
      <Select
        value={value}
        onValueChange={(v) => value.set(v)}
        options={options}
        aria-label="Dynamic Select"
      />
    ));

    const trigger = container.querySelector('button[aria-label="Dynamic Select"]') as HTMLButtonElement;
    trigger.click();

    const initialOptions = Array.from(document.body.querySelectorAll('[role="option"]'));
    expect(initialOptions.length).toBe(3);

    // Changing value while open must update aria-selected in place without recreating option DOM nodes.
    value.set("c");
    const afterValueOptions = Array.from(document.body.querySelectorAll('[role="option"]'));
    expect(afterValueOptions[0]).toBe(initialOptions[0]);
    expect(afterValueOptions[2]).toBe(initialOptions[2]);
    expect(afterValueOptions[2].getAttribute("aria-selected")).toBe("true");

    // Move highlight to index 2 ("c"), then shrink options to 1 item; Enter must select the clamped valid option.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    options.set([{ value: "x", label: "Only X" }]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(value.get()).toBe("x");

    unmount();
    container.remove();
  });
});
