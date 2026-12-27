import { afterEach, expect, it } from "vitest";
import {
  computed, createRootContext, createRouter, ErrorBoundary, For, mount, signal,
  type Context, type Resource,
} from "underreact";
import { cleanup, render, renderHook } from "underreact/x/testing";
import { Portal } from "underreact/x/ui/portal";
import { createConfirm } from "underreact/x/ui/dialog";

afterEach(cleanup);

it("H01 validates a newly watched computed after an immediate write", () => {
  const { ctx } = renderHook(() => {});
  const s = signal(0);
  const doubled = computed(() => s.get() * 2);
  const seen: number[] = [];
  ctx.watch(doubled, n => {
    seen.push(n);
    if (!n) s.set(1);
  }, { immediate: true });
  expect(doubled.peek()).toBe(2);
  expect(seen).toEqual([0, 2]);
});

it("H01 redirects from a first-render ref", () => {
  const r = createRouter({ mode: "memory" });
  const { container } = render(<r.Router routes={[
    { path: "/", component: () => <i ref={() => r.navigate("/b")}>a</i> },
    { path: "/b", component: () => "b" },
  ]} />);
  expect(container.textContent).toBe("b");
  expect(r.pathname.peek()).toBe("/b");
});

it("H02 counts throwing watcher runs toward the cycle limit", () => {
  const { ctx } = renderHook(() => {});
  const s = signal(0);
  ctx.watch(s, n => {
    if (n < 150) s.set(n + 1);
    throw new Error("user error");
  });
  expect(() => s.set(1)).toThrow("infinite reactive update cycle");
  expect(s.peek()).toBeLessThan(150);
});

it("H03 keeps unrelated work live after a cycle", () => {
  const { ctx } = renderHook(() => {});
  const a = signal(0);
  const b = signal(0);
  const seen: number[] = [];
  ctx.watch(b, n => seen.push(n));
  ctx.watch(a, n => {
    a.set(n + 1);
    if (n === 100) b.set(1);
  });
  expect(() => a.set(1)).toThrow("infinite reactive update cycle");
  b.set(2);
  expect(seen.at(-1)).toBe(2);
});

it("H04 commits live rows after a later ref replaces an earlier branch", () => {
  const show = signal(false);
  const { container } = render(
    <For each={() => [1, 2]} key={n => n}>
      {item => item.peek() === 1
        ? () => show.get() ? <b>new</b> : <i>old</i>
        : <span ref={() => show.set(true)} />}
    </For>,
  );
  expect(container.textContent).toBe("new");
  show.set(false);
  expect(container.textContent).toBe("old");
});

it("H05 stops reload if abort synchronously disposes the owner", () => {
  const { ctx } = renderHook(() => {});
  const requests: AbortSignal[] = [];
  const res = ctx.resource(null, (_, abort) => {
    requests.push(abort);
    abort.addEventListener("abort", () => ctx.dispose());
    return new Promise<number>(() => {});
  });
  res.reload();
  expect(requests).toHaveLength(1);
  expect(requests[0].aborted).toBe(true);
});

it("H06 ignores synchronous errors from a superseded reload", async () => {
  const { ctx } = renderHook(() => {});
  let calls = 0;
  const res: Resource<number> = ctx.resource(null, () => {
    if (++calls === 2) {
      res.reload();
      throw new Error("old");
    }
    return Promise.resolve(calls);
  });
  res.reload();
  expect(res.loading.peek()).toBe(true);
  expect(res.err.peek()).toBeUndefined();
  await Promise.resolve();
  expect(res.data.peek()).toBe(3);
});

it("H07 catches an initial portal mount callback failure", () => {
  function Broken(_: unknown, ctx: Context) {
    ctx.onMount(() => { throw new Error("boom"); });
    return "broken";
  }
  const { container } = render(
    <ErrorBoundary fallback={e => e.message}><Portal open><Broken /></Portal></ErrorBoundary>,
  );
  expect(container.textContent).toBe("boom");
  expect(document.querySelector("[data-underreact-portal]")).toBeNull();
});

it("H08 routes delayed portal render failures to the boundary and supports reset", () => {
  const open = signal(false);
  let fail = true;
  let reset!: () => void;
  const { container } = render(
    <ErrorBoundary fallback={(e, retry) => { reset = retry; return e.message; }}>
      <Portal open={open} lockScroll render={() => {
        if (fail) throw new Error("open failed");
        return "recovered";
      }} />
    </ErrorBoundary>,
  );
  open.set(true);
  expect(container.textContent).toBe("open failed");
  expect(document.body.style.overflow).not.toBe("hidden");
  fail = false;
  reset();
  expect(document.querySelector("[data-underreact-portal]")?.textContent).toBe("recovered");
});

it("M01 does not mount a branch during sibling teardown", () => {
  const show = signal(false);
  let setups = 0;
  function Last(_: unknown, ctx: Context) {
    ctx.defer(() => show.set(true));
    return null;
  }
  function New() { setups++; return null; }
  render(<>{() => show.get() ? <New /> : null}<Last /></>).unmount();
  expect(setups).toBe(0);
});

it("M02 waits for attachment after a sibling ref enables a branch", () => {
  const show = signal(false);
  const connected: boolean[] = [];
  function Measured(_: unknown, ctx: Context) {
    let node!: Element;
    ctx.onMount(() => connected.push(node.isConnected));
    return <i ref={el => node = el} />;
  }
  render(<>{() => show.get() ? <Measured /> : null}<b ref={() => show.set(true)} /></>);
  expect(connected).toEqual([true]);
});

it("M03 removes static DOM on parent disposal", () => {
  const parent = createRootContext();
  const host = document.createElement("div");
  const stop = mount(host, <button>stale</button>, parent);
  parent.dispose();
  expect(host.childNodes.length).toBe(0);
  stop();
});

it("M16 settles a confirmation even if a close observer throws", async () => {
  const { ctx } = renderHook(() => {});
  const controller = createConfirm<string>();
  ctx.watch(controller.current, v => { if (v === null) throw new Error("close"); });
  const pending = controller.confirm("delete");
  expect(() => controller.resolve(true)).toThrow("close");
  expect(await Promise.race([pending, Promise.resolve("pending")])).toBe(true);
});

it("H03 permits a computed to stabilize on the last allowed run", () => {
  const { ctx } = renderHook(() => {});
  const s = signal(0);
  ctx.watch(() => Math.min(s.get(), 100), n => s.set(n + 1));
  s.set(1);
  expect(s.peek()).toBe(101);
});

it("H05 keeps the newest request when an abort listener reloads", () => {
  const { ctx } = renderHook(() => {});
  const requests: AbortSignal[] = [];
  const res: Resource<number> = ctx.resource(null, (_, abort) => {
    requests.push(abort);
    if (requests.length === 1) abort.addEventListener("abort", () => res.reload());
    return new Promise<number>(() => {});
  });
  res.reload();
  expect(requests).toHaveLength(2);
  ctx.dispose();
  expect(requests.every(r => r.aborted)).toBe(true);
});
