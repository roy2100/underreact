import { describe, expect, it, vi } from "vitest";
import { batch, computed, effect, isSignal, read, signal, untrack, type MaybeReactive } from "../src/signal";

describe("signal", () => {
  it("reads, sets, and updates values with Object.is deduplication", () => {
    const count = signal(0);
    expect(isSignal(count)).toBe(true);
    expect(isSignal({})).toBe(false);
    expect(count.get()).toBe(0);
    expect(count.peek()).toBe(0);

    const calls = vi.fn();
    const dispose = effect(() => {
      calls(count.get());
    });
    expect(calls).toHaveBeenCalledTimes(1);
    expect(calls).toHaveBeenLastCalledWith(0);

    count.set(0);
    expect(calls).toHaveBeenCalledTimes(1);

    count.set(1);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(calls).toHaveBeenLastCalledWith(1);

    count.update((n) => n + 5);
    expect(count.get()).toBe(6);
    expect(calls).toHaveBeenCalledTimes(3);

    // NaN deduplication via Object.is
    const num = signal(NaN);
    const nanCalls = vi.fn();
    const disposeNan = effect(() => {
      nanCalls(num.get());
    });
    num.set(NaN);
    expect(nanCalls).toHaveBeenCalledTimes(1);

    dispose();
    disposeNan();
  });

  it("peek() and untrack() do not create subscriptions", () => {
    const a = signal(1);
    const b = signal(10);
    const seen: number[] = [];

    const dispose = effect(() => {
      const av = a.get();
      const bv = b.peek();
      const bv2 = untrack(() => b.get());
      seen.push(av + bv + bv2);
    });

    expect(seen).toEqual([21]);

    b.set(20);
    expect(seen).toEqual([21]);

    a.set(2);
    expect(seen).toEqual([21, 42]);

    dispose();
  });

  it("computed is lazy, cached, and glitch-free on diamond dependencies", () => {
    const a = signal(1);
    const bFn = vi.fn(() => a.get() * 2);
    const cFn = vi.fn(() => a.get() * 3);
    const b = computed(bFn);
    const c = computed(cFn);
    const dFn = vi.fn(() => b.get() + c.get());
    const d = computed(dFn);

    // Lazy: nothing computed yet
    expect(bFn).toHaveBeenCalledTimes(0);
    expect(cFn).toHaveBeenCalledTimes(0);
    expect(dFn).toHaveBeenCalledTimes(0);

    const observed: number[] = [];
    const dispose = effect(() => {
      observed.push(d.get());
    });

    expect(observed).toEqual([5]);
    expect(bFn).toHaveBeenCalledTimes(1);
    expect(cFn).toHaveBeenCalledTimes(1);
    expect(dFn).toHaveBeenCalledTimes(1);

    // Single update to A must recompute B, C, D exactly once and trigger effect once
    a.set(2);
    expect(observed).toEqual([5, 10]);
    expect(bFn).toHaveBeenCalledTimes(2);
    expect(cFn).toHaveBeenCalledTimes(2);
    expect(dFn).toHaveBeenCalledTimes(2);

    // Reading d again while clean does not recompute
    expect(d.get()).toBe(10);
    expect(dFn).toHaveBeenCalledTimes(2);

    dispose();
  });

  it("skips downstream recomputation when intermediate computed value does not change", () => {
    const a = signal(1);
    const isPositive = computed(() => a.get() > 0);
    const labelFn = vi.fn(() => (isPositive.get() ? "pos" : "non-pos"));
    const label = computed(labelFn);

    const results: string[] = [];
    const dispose = effect(() => {
      results.push(label.get());
    });

    expect(results).toEqual(["pos"]);
    expect(labelFn).toHaveBeenCalledTimes(1);

    a.set(5);
    expect(results).toEqual(["pos"]);
    expect(labelFn).toHaveBeenCalledTimes(1);

    a.set(-1);
    expect(results).toEqual(["pos", "non-pos"]);
    expect(labelFn).toHaveBeenCalledTimes(2);

    dispose();
  });

  it("batch() coalesces multiple synchronous writes", () => {
    const first = signal("Ada");
    const last = signal("Lovelace");
    const full = computed(() => `${first.get()} ${last.get()}`);
    const seen: string[] = [];

    const dispose = effect(() => {
      seen.push(full.get());
    });

    batch(() => {
      first.set("Grace");
      last.set("Hopper");
    });

    expect(seen).toEqual(["Ada Lovelace", "Grace Hopper"]);
    dispose();
  });

  it("cleans up subscriptions completely after dispose (no dangling observers)", () => {
    const a = signal(1);
    const doubled = computed(() => a.get() * 2);
    const calls = vi.fn();

    const dispose = effect(() => {
      calls(doubled.get());
    });

    expect(calls).toHaveBeenCalledTimes(1);
    dispose();
    // Idempotent dispose
    dispose();

    a.set(2);
    expect(calls).toHaveBeenCalledTimes(1);

    // Unwatched computed still returns fresh value when read directly
    expect(doubled.get()).toBe(4);
    expect(doubled.peek()).toBe(4);

    // Dynamic dependency switching drops unused sources
    const flag = signal(true);
    const x = signal(1);
    const y = signal(10);
    const dynamicCalls = vi.fn();
    const disposeDyn = effect(() => {
      dynamicCalls(flag.get() ? x.get() : y.get());
    });
    expect(dynamicCalls).toHaveBeenCalledTimes(1);

    flag.set(false);
    expect(dynamicCalls).toHaveBeenCalledTimes(2);

    // x is no longer tracked
    x.set(999);
    expect(dynamicCalls).toHaveBeenCalledTimes(2);

    y.set(20);
    expect(dynamicCalls).toHaveBeenCalledTimes(3);

    disposeDyn();
  });

  it("read() resolves plain values, signals, and thunks reactively", () => {
    const s = signal(10);
    const plain: MaybeReactive<number> = 5;
    const thunk: MaybeReactive<number> = () => s.get() * 2;

    expect(read(plain)).toBe(5);
    expect(read(s)).toBe(10);
    expect(read(thunk)).toBe(20);

    const seen: number[] = [];
    const dispose = effect(() => {
      seen.push(read(plain) + read(s) + read(thunk));
    });

    expect(seen).toEqual([35]);
    s.set(20);
    expect(seen).toEqual([35, 65]);

    dispose();
  });

  it("forbids writing to a signal inside computed() (direct, indirect, and same-value writes)", () => {
    const src = signal(1);
    const side = signal(0);

    const directWrite = computed(() => {
      // underreact-ignore write-in-computed
      side.set(src.get());
      return src.get() * 2;
    });
    expect(() => directWrite.get()).toThrow("cannot write to a signal inside computed()");

    const helper = () => side.set(0); // same value as initial 0
    const indirectWrite = computed(() => {
      helper();
      return src.get();
    });
    expect(() => indirectWrite.get()).toThrow("cannot write to a signal inside computed()");
  });

  it("includes recent cycle steps in infinite reactive update cycle errors", () => {
    const a = signal(0);
    const dispose = effect(function pingPong() {
      const v = a.get();
      if (v > 0) {
        a.set(v + 1);
      }
    });

    let errMsg = "";
    try {
      a.set(1);
    } catch (err) {
      errMsg = (err as Error).message;
    }

    expect(errMsg).toContain("infinite reactive update cycle detected");
    expect(errMsg).toContain("Recent cycle steps:");
    expect(errMsg).toContain("effect(pingPong)");
    expect(errMsg).toContain("=>");

    dispose();
  });
});
