import path from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { checkSource } from "../scripts/check-underreact";
import {
  batch,
  computed,
  createElement,
  createRootContext,
  ErrorBoundary,
  For,
  mount,
  signal,
  untrack,
  type Context,
  type ReadonlySignal,
} from "../src/index";
import { createConfirm, Dialog } from "../x/ui/dialog";
import { Portal } from "../x/ui/portal";

function createContainer(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

describe("Phase 1: Reactive graph & Context transaction hardening", () => {
  it("B01: multi-layer computed chain recovers automatically after mid-chain error", () => {
    const ctx = createRootContext();
    const a = signal(0);
    const b = computed(() => {
      if (a.get() === 1) throw new Error("boom");
      return a.get();
    });
    const c = computed(() => b.get() * 2);
    const seen: number[] = [];

    ctx.watch(c, (v) => seen.push(v), { immediate: true });
    expect(seen).toEqual([0]);

    expect(() => a.set(1)).toThrow("boom");
    a.set(2);
    a.set(3);

    expect(seen).toEqual([0, 4, 6]);
    ctx.dispose();
  });

  it("B01b: downstream computed can catch upstream computed error and return fallback", () => {
    const ctx = createRootContext();
    const a = signal(0);
    const b = computed(() => {
      if (a.get() === 1) throw new Error("upstream-boom");
      return a.get();
    });
    const safe = computed(() => {
      try {
        return b.get() * 10;
      } catch {
        return -1;
      }
    });
    const seen: number[] = [];

    ctx.watch(safe, (v) => seen.push(v), { immediate: true });
    a.set(1);
    a.set(2);

    expect(seen).toEqual([0, -1, 20]);
    ctx.dispose();
  });

  it("B02: direct and indirect cyclic computed dependencies fail deterministically without stack overflow", () => {
    const selfRef: ReadonlySignal<number> = computed(() => selfRef.get());
    expect(() => selfRef.get()).toThrow("cyclic computed dependency");
    expect(() => selfRef.get()).toThrow("cyclic computed dependency");
    expect(() => selfRef.peek()).toThrow("cyclic computed dependency");

    let b!: ReadonlySignal<number>;
    const a: ReadonlySignal<number> = computed(() => b.get() + 1);
    b = computed(() => a.get() + 1);
    expect(() => a.get()).toThrow("cyclic computed dependency");
    expect(() => a.get()).toThrow("cyclic computed dependency");
  });

  it("B02b: dynamic cyclic computed cleans up all upstream observers on dispose and recovers when cycle breaks", () => {
    const enabled = signal(false);
    const x: ReadonlySignal<number> = computed(() => (enabled.get() ? x.get() : 1));
    const ctx = createRootContext();
    const seen: number[] = [];

    ctx.watch(x, (v) => seen.push(v), { immediate: true });
    expect(seen).toEqual([1]);

    expect(() => enabled.set(true)).toThrow("cyclic computed dependency");

    // Recovers when cycle condition turns false
    enabled.set(false);
    expect(x.get()).toBe(1);

    // Trigger cycle again then dispose; verify no leaked observers
    expect(() => enabled.set(true)).toThrow("cyclic computed dependency");
    ctx.dispose();

    const internalEnabled = enabled as unknown as { observers: Set<unknown> };
    const internalX = x as unknown as { sources: Map<unknown, number>; observers: Set<unknown> };
    expect(internalX.sources.has(internalX)).toBe(false);
    expect(internalX.observers.size).toBe(0);
    expect(internalEnabled.observers.size).toBe(0);
  });

  it("B03: immediate watcher writing to its own source during initial run observes the update", () => {
    const ctx = createRootContext();
    const count = signal(0);
    const seen: number[] = [];

    ctx.watch(
      count,
      (value) => {
        seen.push(value);
        if (value === 0) count.set(1);
      },
      { immediate: true },
    );

    expect(count.peek()).toBe(1);
    expect(seen).toEqual([0, 1]);
    ctx.dispose();
  });

  it("B03b: immediate watcher writing to its source inside batch defers re-run until batch ends", () => {
    const ctx = createRootContext();
    const count = signal(0);
    const seen: number[] = [];

    batch(() => {
      ctx.watch(
        count,
        (value) => {
          seen.push(value);
          if (value === 0) count.set(1);
        },
        { immediate: true },
      );
      expect(seen).toEqual([0]);
    });

    expect(seen).toEqual([0, 1]);
    ctx.dispose();
  });

  it("B04: immediate watch callback throwing rolls back registered cleanups in LIFO order", () => {
    const ctx = createRootContext();
    const count = signal(0);
    const order: string[] = [];

    expect(() => {
      ctx.watch(
        count,
        (_, onCleanup) => {
          onCleanup(() => order.push("first"));
          onCleanup(() => order.push("second"));
          throw new Error("init-failed");
        },
        { immediate: true },
      );
    }).toThrow("init-failed");

    expect(order).toEqual(["second", "first"]);

    ctx.dispose();
    expect(order).toEqual(["second", "first"]);
  });

  it("B14: watch cleanup runs untracked and stops callback if cleanup disposes context", () => {
    const ctx = createRootContext();
    const trigger = signal(0);
    const unrelated = signal(10);
    const seen: number[] = [];

    ctx.watch(
      trigger,
      (v, onCleanup) => {
        seen.push(v);
        onCleanup(() => {
          unrelated.get();
          if (v === 1) {
            ctx.dispose();
          }
        });
      },
      { immediate: true },
    );

    trigger.set(1);
    expect((unrelated as unknown as { observers: Set<unknown> }).observers.size).toBe(0);

    // Cleanup for v=1 disposes ctx; v=2 callback must not run
    trigger.set(2);
    expect(seen).toEqual([0, 1]);
    expect(ctx.signal.aborted).toBe(true);
  });

  it("B16: deep acyclic reactive chain (>100 hops) succeeds while true cycles still throw", () => {
    const ctx = createRootContext();
    const signals = Array.from({ length: 120 }, () => signal(0));
    for (let i = 0; i < signals.length - 1; i += 1) {
      const next = signals[i + 1];
      ctx.watch(signals[i], (v) => next.set(v + 1));
    }

    signals[0].set(1);
    expect(signals[signals.length - 1].peek()).toBe(120);

    // True cycle is still caught
    const loop = signal(0);
    ctx.watch(loop, (v) => loop.set(v + 1));
    expect(() => loop.set(1)).toThrow("infinite reactive update cycle");

    ctx.dispose();
  });

  it("unobserved 16-layer diamond computed graph validates in bounded O(1) hits without writes", () => {
    const source = signal(0);
    let hits = 0;
    const internalSource = source as unknown as { refresh: () => void };
    const origRefresh = internalSource.refresh.bind(internalSource);
    internalSource.refresh = () => {
      hits += 1;
      origRefresh();
    };

    let node: ReadonlySignal<number> = source;
    for (let i = 0; i < 16; i += 1) {
      const prev = node;
      const left = computed(() => prev.get());
      const right = computed(() => prev.get());
      node = computed(() => left.get() + right.get());
    }

    expect(node.get()).toBe(0);
    hits = 0;
    expect(node.get()).toBe(0);
    expect(hits).toBe(0);

    // After a write, diamond still avoids exponential re-validation
    source.set(1);
    hits = 0;
    expect(node.get()).toBe(2 ** 16);
    expect(hits).toBeLessThanOrEqual(4);
  });

  it("public untrack() prevents dependency tracking and ctx.watch() returns idempotent stop()", () => {
    const ctx = createRootContext();
    const a = signal(1);
    const b = signal(10);
    const sum = computed(() => a.get() + untrack(() => b.get()));

    expect(sum.get()).toBe(11);
    b.set(20);
    expect(sum.get()).toBe(11);
    a.set(2);
    expect(sum.get()).toBe(22);

    const seen: number[] = [];
    let cleanups = 0;
    const stop = ctx.watch(
      a,
      (v, onCleanup) => {
        seen.push(v);
        onCleanup(() => {
          cleanups += 1;
        });
      },
      { immediate: true },
    );

    a.set(3);
    expect(seen).toEqual([2, 3]);
    expect(cleanups).toBe(1);

    stop();
    stop(); // idempotent
    expect(cleanups).toBe(2);

    a.set(4);
    expect(seen).toEqual([2, 3]);

    ctx.dispose();
    expect(cleanups).toBe(2);
  });
});

describe("Phase 2: DOM range, For, ErrorBoundary, Portal & Dialog hardening", () => {
  it("B05: Fragment sibling ref mutating signal during mount leaves no stale or duplicated nodes", () => {
    const container = createContainer();
    const hidden = signal(false);

    const unmount = mount(
      container,
      <>
        {() => (hidden.get() ? null : "old")}
        <i ref={() => hidden.set(true)} />
      </>,
    );

    expect(container.textContent).toBe("");
    hidden.set(false);
    expect(container.textContent).toBe("old");

    unmount();

    // Reverse direction: initially hidden, ref shows node during mount
    const shown = signal(false);
    const unmount2 = mount(
      container,
      <>
        {() => (shown.get() ? "new" : null)}
        <i ref={() => shown.set(true)} />
      </>,
    );
    expect(container.textContent).toBe("new");

    unmount2();
    container.remove();
  });

  it("B06: <For> rejects duplicate keys on initial mount and updates without leaking DOM or Context", () => {
    const container = createContainer();
    const initRows = signal([1, 1]);
    let initDisposed = 0;

    expect(() =>
      mount(
        container,
        <For each={initRows} key={(x) => x}>
          {(item, itemCtx) => {
            itemCtx.defer(() => {
              initDisposed += 1;
            });
            return <span>{item}</span>;
          }}
        </For>,
      ),
    ).toThrow(/duplicate <For> key "1"/);
    expect(container.querySelectorAll("span")).toHaveLength(0);
    expect(initDisposed).toBe(0);

    // Update with duplicate key preserves previous valid list
    const rows = signal([1, 2]);
    let disposed = 0;
    const unmount = mount(
      container,
      <For each={rows} key={(x) => x}>
        {(item, itemCtx) => {
          itemCtx.defer(() => {
            disposed += 1;
          });
          return <span>{item}</span>;
        }}
      </For>,
    );

    expect(container.querySelectorAll("span")).toHaveLength(2);
    expect(() => rows.set([1, 2, 1])).toThrow(/duplicate <For> key "1"/);
    expect(container.querySelectorAll("span")).toHaveLength(2);
    expect(disposed).toBe(0);

    rows.set([]);
    expect(container.querySelectorAll("span")).toHaveLength(0);
    expect(disposed).toBe(2);

    unmount();
    container.remove();
  });

  it("B08: Portal mount failure rolls back scroll lock, escape handler, and host node", () => {
    const container = createContainer();
    document.body.style.overflow = "";
    let escaped = 0;

    const unmount = mount(
      container,
      <ErrorBoundary fallback={() => "caught"}>
        <Portal open lockScroll onEscape={() => { escaped += 1; }}>
          {() => {
            throw new Error("portal-boom");
          }}
        </Portal>
      </ErrorBoundary>,
    );

    expect(container.textContent).toBe("caught");
    expect(document.body.style.overflow).toBe("");
    expect(document.querySelectorAll("[data-underreact-portal]")).toHaveLength(0);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(escaped).toBe(0);

    unmount();
    container.remove();
  });

  it("B09: nested ErrorBoundary forwards update-time fallback error to outer boundary", () => {
    const container = createContainer();
    const broken = signal(false);
    let innerFallbackDisposed = 0;

    const unmount = mount(
      container,
      <ErrorBoundary fallback={(err) => `outer:${err.message}`}>
        <ErrorBoundary
          fallback={(_err, _reset) => {
            throw new Error("inner-fb-boom");
          }}
        >
          {() => {
            if (broken.get()) throw new Error("inner-boom");
            return "ok";
          }}
        </ErrorBoundary>
      </ErrorBoundary>,
    );

    expect(container.textContent).toBe("ok");
    expect(() => broken.set(true)).not.toThrow();
    expect(container.textContent).toBe("outer:inner-fb-boom");
    expect(innerFallbackDisposed).toBe(0);

    unmount();
    container.remove();
  });

  it("B10: controlled <select value={sig}> re-syncs value after dynamic <For> options load", () => {
    const container = createContainer();
    const selected = signal("a");
    const options = signal<string[]>([]);

    const unmount = mount(
      container,
      <select value={selected}>
        <For each={options} key={(x) => x}>
          {(x) => <option value={x}>{x}</option>}
        </For>
      </select>,
    );

    const selectEl = container.querySelector("select") as HTMLSelectElement;
    options.set(["a", "b", "c"]);
    expect(selectEl.value).toBe("a");

    selected.set("b");
    expect(selectEl.value).toBe("b");

    unmount();
    container.remove();
  });

  it("B11: <For> and <ErrorBoundary> inside <foreignObject> create XHTML nodes on updates", () => {
    const container = createContainer();
    const rows = signal([1]);
    const broken = signal(false);
    const HTML_NS = "http://www.w3.org/1999/xhtml";

    const unmount = mount(
      container,
      <svg>
        <foreignObject>
          <For each={rows} key={(x) => x}>
            {(item) => <div class="fo-row">{item}</div>}
          </For>
          <ErrorBoundary fallback={() => <div class="fo-fb">fallback</div>}>
            {() => {
              if (broken.get()) throw new Error("fo-err");
              return <div class="fo-ok">ok</div>;
            }}
          </ErrorBoundary>
        </foreignObject>
      </svg>,
    );

    rows.set([1, 2]);
    const rowDivs = Array.from(container.querySelectorAll(".fo-row"));
    expect(rowDivs).toHaveLength(2);
    expect(rowDivs.every((el) => el.namespaceURI === HTML_NS)).toBe(true);

    broken.set(true);
    const fbDiv = container.querySelector(".fo-fb")!;
    expect(fbDiv.namespaceURI).toBe(HTML_NS);

    unmount();
    container.remove();
  });

  it("B12: setting both innerHTML and children on the same element throws explicitly", () => {
    const container = createContainer();
    expect(() =>
      mount(
        container,
        <div innerHTML="<b>hi</b>">
          <span>child</span>
        </div>,
      ),
    ).toThrow(/cannot set both innerHTML and children/);
    container.remove();
  });

  it("B15: ctx.onMount errors are caught by ancestor ErrorBoundary", () => {
    const container = createContainer();

    function BadMount(_p: Record<string, never>, ctx: Context) {
      ctx.onMount(() => {
        throw new Error("mount-hook-boom");
      });
      return <div>initial</div>;
    }

    const unmount = mount(
      container,
      <ErrorBoundary fallback={(err) => `caught:${err.message}`}>
        <BadMount />
      </ErrorBoundary>,
    );

    expect(container.textContent).toBe("caught:mount-hook-boom");
    unmount();
    container.remove();
  });

  it("B17: Portal and Dialog treat zero-arg function children as reactive thunks", () => {
    const container = createContainer();
    const open = signal(true);
    const count = signal(1);

    const unmount = mount(
      container,
      <>
        <Portal open={open} container={container}>
          {() => <span class="portal-count">{count.get()}</span>}
        </Portal>
        <Dialog open={open} onClose={() => open.set(false)} container={container}>
          {() => <span class="dialog-count">{count.get()}</span>}
        </Dialog>
      </>,
    );

    expect(container.querySelector(".portal-count")?.textContent).toBe("1");
    expect(container.querySelector(".dialog-count")?.textContent).toBe("1");

    count.set(2);
    expect(container.querySelector(".portal-count")?.textContent).toBe("2");
    expect(container.querySelector(".dialog-count")?.textContent).toBe("2");

    unmount();

    // Explicit render prop and parameterized Dialog children also work
    const open2 = signal(true);
    let closedViaApi = false;
    const unmount2 = mount(
      container,
      <>
        <Portal
          open={open2}
          container={container}
          render={() => <span class="portal-render">via-render</span>}
        />
        <Dialog open={open2} onClose={() => { closedViaApi = true; }} container={container}>
          {({ close }) => (
            <button class="dialog-close-btn" onClick={close}>
              Close
            </button>
          )}
        </Dialog>
      </>,
    );

    expect(container.querySelector(".portal-render")?.textContent).toBe("via-render");
    (container.querySelector(".dialog-close-btn") as HTMLButtonElement).click();
    expect(closedViaApi).toBe(true);

    unmount2();
    container.remove();
  });

  it("supports CSS custom properties and clearing style via null/false", () => {
    const container = createContainer();
    const style = signal<Record<string, string | null> | null>({
      "--accent": "blue",
      color: "red",
    });

    const unmount = mount(container, <div style={style} />);
    const div = container.firstElementChild as HTMLDivElement;
    expect(div.style.getPropertyValue("--accent")).toBe("blue");
    expect(div.style.color).toBe("red");

    style.set({ "--accent": null, color: "green" });
    expect(div.style.getPropertyValue("--accent")).toBe("");
    expect(div.style.color).toBe("green");

    style.set(null);
    expect(div.getAttribute("style")).toBeNull();

    unmount();
    container.remove();
  });

  it("B18: createConfirm resolves properly when watcher calls resolve() synchronously", async () => {
    const ctx = createRootContext();
    const confirmCtrl = createConfirm<string>();

    ctx.watch(confirmCtrl.current, (payload) => {
      if (payload === "auto-yes") {
        confirmCtrl.resolve(true);
      }
    });

    const result = await confirmCtrl.confirm("auto-yes");
    expect(result).toBe(true);
    expect(confirmCtrl.current.peek()).toBeNull();
    ctx.dispose();
  });
});

describe("Phase 3: TSX compatibility, types, tree-shaking & static checks", () => {
  it("B07: key-after-spread compiles via createElement and works with <For> and __self/__source stripping", () => {
    const container = createContainer();
    const rows = signal([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const forProps = { each: rows };

    // Real TSX key-after-spread emits createElement(For, { ...forProps, key }, children)
    const unmount = mount(
      container,
      <For {...forProps} key={(x) => x.id}>
        {(item) => <span class="row">{() => item.get().label}</span>}
      </For>,
    );

    expect(Array.from(container.querySelectorAll(".row")).map((n) => n.textContent)).toEqual([
      "Alpha",
      "Beta",
    ]);

    unmount();

    // Direct createElement strips dev-mode __self / __source metadata
    const el = createElement(
      "div",
      { id: "box", __self: {}, __source: { fileName: "x.tsx", lineNumber: 1 } },
      "hello",
      " world",
    );
    const unmount2 = mount(container, el);
    const box = container.querySelector("#box")!;
    expect(box.textContent).toBe("hello world");
    expect(box.hasAttribute("__self")).toBe(false);
    expect(box.hasAttribute("__source")).toBe(false);

    unmount2();
    container.remove();
  });

  it("B19: later static className overrides earlier reactive class without later overwrite", () => {
    const container = createContainer();
    const cls = signal("dynamic-1");

    const unmount = mount(container, <div class={cls} className="static-win" />);
    const div = container.firstElementChild as HTMLDivElement;
    expect(div.className).toBe("static-win");

    cls.set("dynamic-2");
    expect(div.className).toBe("static-win");

    unmount();
    container.remove();
  });

  it("supports components returning primitives, arrays, signals, and reactive thunks + typed currentTarget", () => {
    const container = createContainer();
    const count = signal(1);
    const inputVal = signal("");

    const Label = () => "hello";
    const Pair = () => [<span class="p1">A</span>, <span class="p2">B</span>];
    const Counter = () => () => `count:${count.get()}`;

    const unmount = mount(
      container,
      <div>
        <Label />
        <Pair />
        <Counter />
        <input
          type="text"
          onInput={(e) => {
            // Typed currentTarget must expose .value without casting
            inputVal.set(e.currentTarget.value);
          }}
        />
      </div>,
    );

    expect(container.textContent).toBe("helloABcount:1");
    count.set(2);
    expect(container.textContent).toBe("helloABcount:2");

    const input = container.querySelector("input")!;
    input.value = "typed";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(inputVal.peek()).toBe("typed");

    unmount();
    container.remove();
  });

  it("checkSource flags bare read(sig) in JSX while allowing read(sig) inside reactive thunks", () => {
    expect(checkSource("<div>{read(visible)}</div>")).toHaveLength(1);
    expect(checkSource("<div>{() => read(visible)}</div>")).toHaveLength(0);
  });

  it("tree-shakes defaultRouter out of signal-only production bundles", async () => {
    const root = path.resolve(import.meta.dirname, "..");
    const virtualEntry = path.join(root, "__virtual_signal_only__.ts");
    const result = await build({
      root,
      logLevel: "silent",
      build: {
        write: false,
        minify: false,
        lib: {
          entry: virtualEntry,
          formats: ["es"],
        },
      },
      plugins: [
        {
          name: "virtual-signal-only",
          enforce: "pre",
          resolveId(id) {
            if (id === virtualEntry) return virtualEntry;
            if (id === "underreact") return path.join(root, "src/index.ts");
            return null;
          },
          load(id) {
            if (id === virtualEntry) {
              return `import { signal } from "underreact"; export const x = signal(1);`;
            }
            return null;
          },
        },
      ],
    });

    const outputs = Array.isArray(result) ? result : [result];
    const chunk = (outputs[0] as { output: Array<{ code: string }> }).output[0];
    expect(chunk.code).not.toContain("createRouter");
    expect(chunk.code).not.toContain("hashchange");
    expect(chunk.code.length).toBeLessThan(3000);
  });
});
