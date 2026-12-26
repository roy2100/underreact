import { describe, expect, it } from "vitest";
import { checkSource } from "../scripts/check-underreact";
import { createRootContext } from "../src/context";
import { SVG_NS } from "../src/dom";
import {
  computed,
  createRouter,
  ErrorBoundary,
  For,
  matchRoute,
  mount,
  signal,
  type Context,
} from "../src/index";

function createContainer(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

describe("Codex audit regressions (#1-#18)", () => {
  it("#1: a throwing effect does not permanently freeze other effects", () => {
    const ctx = createRootContext();
    const a = signal(0);
    const seen: number[] = [];

    ctx.watch(a, (v) => {
      if (v === 1) throw new Error("boom");
    });
    ctx.watch(a, (v) => {
      seen.push(v);
    });

    expect(() => a.set(1)).toThrow("boom");
    expect(seen).toEqual([1]);

    a.set(2);
    expect(seen).toEqual([1, 2]);
    ctx.dispose();
  });

  it("#2: an effect that throws on first run disposes itself and does not leak", () => {
    const container = createContainer();
    const a = signal(0);
    let runs = 0;

    const unmount = mount(
      container,
      <ErrorBoundary fallback={() => "failed"}>
        {() => {
          runs += 1;
          a.get();
          throw new Error("boom");
        }}
      </ErrorBoundary>,
    );

    expect(container.textContent).toBe("failed");
    expect(runs).toBe(1);

    unmount();
    expect(() => a.set(1)).not.toThrow();
    expect(runs).toBe(1);
    container.remove();
  });

  it("#3: a computed that throws recovers and notifies downstream watchers on valid input", () => {
    const ctx = createRootContext();
    const a = signal(0);
    const b = computed(() => {
      if (a.get() === 1) throw new Error("boom");
      return a.get();
    });
    const seen: number[] = [];

    ctx.watch(b, (v) => seen.push(v));

    expect(() => a.set(1)).toThrow("boom");
    a.set(2);
    a.set(3);
    expect(seen).toEqual([2, 3]);
    ctx.dispose();
  });

  it("#4: <For> tracks live DOM ranges and never re-inserts replaced/destroyed row nodes", () => {
    const container = createContainer();
    const rows = signal([{ id: 1, name: "A" }]);

    const unmount = mount(
      container,
      <For each={rows} key={(x) => x.id}>
        {(item) => () => {
          const name = item.get().name;
          return <span>{name}</span>;
        }}
      </For>,
    );

    expect(container.querySelectorAll("span")).toHaveLength(1);
    expect(container.querySelector("span")?.textContent).toBe("A");

    rows.set([{ id: 1, name: "B" }]);
    rows.set([...rows.peek()]);

    expect(container.querySelectorAll("span")).toHaveLength(1);
    expect(container.querySelector("span")?.textContent).toBe("B");

    unmount();
    container.remove();
  });

  it("#5: writing to a signal inside an effect watching it re-runs instead of swallowing", () => {
    const ctx = createRootContext();
    const a = signal(0);
    const seen: number[] = [];

    ctx.watch(a, (v) => {
      seen.push(v);
      if (v === 1) a.set(2);
    });

    a.set(1);
    expect(a.peek()).toBe(2);
    expect(seen).toEqual([1, 2]);
    ctx.dispose();
  });

  it("#5b: memory router redirect inside ctx.onMount updates rendered view", () => {
    const container = createContainer();
    const router = createRouter({ mode: "memory", initialPath: "/" });

    function PageA(_p: { params: Record<string, string> }, ctx: Context) {
      ctx.onMount(() => router.navigate("/b"));
      return <div class="page">A</div>;
    }
    function PageB(_p: { params: Record<string, string> }, _ctx: Context) {
      return <div class="page">B</div>;
    }
    function Home(_p: { params: Record<string, string> }, _ctx: Context) {
      return <div class="page">Home</div>;
    }

    const unmount = mount(
      container,
      <router.Router
        mode="memory"
        routes={[
          { path: "/", component: Home },
          { path: "/a", component: PageA },
          { path: "/b", component: PageB },
        ]}
      />,
    );

    router.navigate("/a");
    expect(router.currentRoute.peek()).toBe("/b");
    expect(container.querySelector(".page")?.textContent).toBe("B");

    unmount();
    container.remove();
  });

  it("#6: ErrorBoundary catches post-mount synchronous reactive render errors and recovers via reset()", () => {
    const container = createContainer();
    const broken = signal(false);

    const unmount = mount(
      container,
      <ErrorBoundary
        fallback={(err, reset) => (
          <div>
            <span class="fb">{err.message}</span>
            <button class="retry" onClick={reset}>
              Retry
            </button>
          </div>
        )}
      >
        <div>
          {() => {
            if (broken.get()) throw new Error("post-mount-boom");
            return "ok";
          }}
        </div>
      </ErrorBoundary>,
    );

    expect(container.textContent).toBe("ok");

    expect(() => broken.set(true)).not.toThrow();
    expect(container.querySelector(".fb")?.textContent).toBe("post-mount-boom");

    broken.set(false);
    (container.querySelector(".retry") as HTMLButtonElement).click();
    expect(container.textContent).toBe("ok");

    unmount();
    container.remove();
  });

  it("#7: dynamic branch render failure immediately disposes partially created branchCtx", () => {
    const container = createContainer();
    const show = signal(false);
    const data = signal(0);
    let aborted = false;

    function Sibling(_p: Record<string, never>, ctx: Context) {
      ctx.defer(() => {
        aborted = ctx.signal.aborted;
      });
      return <span>{data}</span>;
    }

    function Crash(): never {
      throw new Error("boom");
    }

    const unmount = mount(
      container,
      <div>
        {() =>
          show.get() ? (
            <>
              <Sibling />
              <Crash />
            </>
          ) : (
            "ok"
          )
        }
      </div>,
    );

    expect(() => show.set(true)).toThrow("boom");
    expect(aborted).toBe(true);

    unmount();
    container.remove();
  });

  it("#8: <For> mid-reconciliation failure rolls back newly created entries cleanly", () => {
    const container = createContainer();
    const rows = signal<number[]>([]);
    const disposed: number[] = [];

    const unmount = mount(
      container,
      <For each={rows} key={(x) => x}>
        {(item, itemCtx) => {
          const val = item.peek();
          if (val === 1) throw new Error("boom");
          itemCtx.defer(() => disposed.push(val));
          return <p>{item}</p>;
        }}
      </For>,
    );

    expect(() => rows.set([2, 1])).toThrow("boom");
    expect(container.querySelectorAll("p")).toHaveLength(0);
    expect(disposed).toEqual([2]);

    rows.set([]);
    expect(container.querySelectorAll("p")).toHaveLength(0);

    unmount();
    container.remove();
  });

  it("#9: mount() disposes rootCtx and cleans up resources if root render throws", () => {
    const container = createContainer();
    const a = signal(0);
    const log: string[] = [];

    function BrokenApp(_p: Record<string, never>, ctx: Context): never {
      ctx.watch(a, (v) => log.push(`leaked:${v}`));
      ctx.defer(() => log.push("disposed"));
      throw new Error("mount-boom");
    }

    expect(() => mount(container, BrokenApp)).toThrow("mount-boom");
    a.set(1);
    expect(log).toEqual(["disposed"]);
    container.remove();
  });

  it("#10: sibling ref mutating a signal during initial mount leaves no stale DOM", () => {
    const container = createContainer();
    const hide = signal(false);

    const unmount = mount(
      container,
      <div>
        {() => (hide.get() ? null : "old")}
        <p ref={() => hide.set(true)} />
      </div>,
    );

    expect(container.textContent).toBe("");
    hide.set(false);
    expect(container.textContent).toBe("old");

    unmount();
    container.remove();
  });

  it("#11: unobserved computed that throws rethrows on subsequent get() instead of returning stale cache", () => {
    const a = signal(0);
    const b = computed(() => {
      if (a.get() === 1) throw new Error("invalid");
      return 42;
    });

    expect(b.get()).toBe(42);
    a.set(1);
    expect(() => b.get()).toThrow("invalid");
    expect(() => b.get()).toThrow("invalid");

    a.set(2);
    expect(b.get()).toBe(42);
  });

  it("#12: <For> and <ErrorBoundary> inside <svg> use SVG namespace on initial render", () => {
    const container = createContainer();
    const rows = signal([1]);

    const unmount = mount(
      container,
      <svg>
        <For each={rows} key={(x) => x}>
          {() => <circle r="5" />}
        </For>
        <ErrorBoundary fallback={() => null}>
          <rect width="10" height="10" />
        </ErrorBoundary>
      </svg>,
    );

    const firstCircle = container.querySelector("circle")!;
    const rect = container.querySelector("rect")!;
    expect(firstCircle.namespaceURI).toBe(SVG_NS);
    expect(rect.namespaceURI).toBe(SVG_NS);

    rows.set([1, 2]);
    const circles = Array.from(container.querySelectorAll("circle"));
    expect(circles).toHaveLength(2);
    expect(circles.every((c) => c.namespaceURI === SVG_NS)).toBe(true);

    unmount();
    container.remove();
  });

  it("#13: <select value={sig}> applies initial value after <option> children are appended", () => {
    const container = createContainer();
    const selected = signal("b");

    const unmount = mount(
      container,
      <select value={selected}>
        <option value="a">A</option>
        <option value="b">B</option>
      </select>,
    );

    const selectEl = container.querySelector("select") as HTMLSelectElement;
    expect(selectEl.value).toBe("b");

    unmount();
    container.remove();
  });

  it("#14: watcher does not execute if a defer callback mutates its signal during ctx.dispose()", () => {
    const ctx = createRootContext();
    const a = signal(0);
    const seen: number[] = [];

    ctx.watch(a, (v) => seen.push(v));
    ctx.defer(() => a.set(1));
    ctx.dispose();

    expect(seen).toEqual([]);
  });

  it("#15: matchRoute returns null instead of throwing URIError on invalid percent-encoding", () => {
    expect(() => matchRoute("/notes/:id", "/notes/%")).not.toThrow();
    expect(matchRoute("/notes/:id", "/notes/%")).toBeNull();
  });

  it("#16: hash router navigating to CJK path mounts the route only once", () => {
    const container = createContainer();
    window.location.hash = "#/";
    const router = createRouter({ mode: "hash" });
    let mounts = 0;

    function Page(props: { params: Record<string, string> }, _ctx: Context) {
      mounts += 1;
      return <div class="cjk">{props.params.id}</div>;
    }

    const unmount = mount(
      container,
      <router.Router
        mode="hash"
        routes={[
          { path: "/", component: () => <div>home</div> },
          { path: "/:id", component: Page },
        ]}
      />,
    );

    router.navigate("/你好");
    window.dispatchEvent(new HashChangeEvent("hashchange"));

    expect(mounts).toBe(1);
    expect(container.querySelector(".cjk")?.textContent).toBe("你好");

    unmount();
    window.location.hash = "";
    container.remove();
  });

  it("#17: reactive style handles string->object and shorthand->longhand transitions cleanly", () => {
    const container = createContainer();
    const style = signal<string | Record<string, string>>("color: red");

    const unmount = mount(container, <div style={style} />);
    const el = container.firstElementChild as HTMLDivElement;

    style.set({ opacity: "0.5" });
    expect(el.style.color).toBe("");
    expect(el.style.opacity).toBe("0.5");

    style.set({ margin: "1px" });
    style.set({ marginTop: "2px" });
    expect(el.style.marginTop).toBe("2px");
    expect(el.style.marginBottom).toBe("");

    unmount();
    container.remove();
  });

  it("#18: checkSource flags IIFE and spread .get() and allows nested JSX inside reactive thunks", () => {
    expect(checkSource("<p>{(() => a.get())()}</p>")).toHaveLength(1);
    expect(checkSource("<div {...{ title: a.get() }} />")).toHaveLength(1);
    expect(checkSource("<div>{() => <span>{a.get()}</span>}</div>")).toHaveLength(0);
  });
});
