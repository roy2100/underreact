import { describe, expect, it, vi } from "vitest";
import { createRootContext, flushContextMounts } from "../src/context";
import { batch, signal } from "../src/signal";

describe("context", () => {
  it("runs defer callbacks in LIFO order and is idempotent", () => {
    const ctx = createRootContext();
    const order: string[] = [];

    ctx.defer(() => order.push("first"));
    ctx.defer(() => order.push("second"));
    ctx.defer(() => order.push("third"));

    expect(ctx.signal.aborted).toBe(false);

    ctx.dispose();
    expect(ctx.signal.aborted).toBe(true);
    expect(order).toEqual(["third", "second", "first"]);

    // Idempotent second dispose
    ctx.dispose();
    expect(order).toEqual(["third", "second", "first"]);

    // Defer registered after dispose runs immediately
    ctx.defer(() => order.push("late"));
    expect(order).toEqual(["third", "second", "first", "late"]);
  });

  it("keeps signal identity across disposal and aborts before cleanup", () => {
    const ctx = createRootContext();
    const signal = ctx.signal;
    const events: string[] = [];
    signal.addEventListener("abort", () => events.push("abort"));
    ctx.defer(() => events.push("cleanup"));

    expect(ctx.signal).toBe(signal);
    ctx.dispose();
    expect(ctx.signal).toBe(signal);
    expect(events).toEqual(["abort", "cleanup"]);
  });

  it("returns a stable aborted signal when first read after disposal", () => {
    const ctx = createRootContext();
    ctx.dispose();
    const signal = ctx.signal;
    expect(signal.aborted).toBe(true);
    expect(ctx.signal).toBe(signal);
  });

  it("returns a stable aborted signal when derived from a disposed parent", () => {
    const parent = createRootContext();
    parent.dispose();
    const child = parent.derive();
    const signal = child.signal;
    expect(signal.aborted).toBe(true);
    expect(child.signal).toBe(signal);
  });

  it("isolates errors thrown in defer callbacks so remaining defers still execute", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = createRootContext();
    const order: string[] = [];

    ctx.defer(() => order.push("first"));
    ctx.defer(() => {
      order.push("boom");
      throw new Error("cleanup failure");
    });
    ctx.defer(() => order.push("third"));

    ctx.dispose();

    expect(order).toEqual(["third", "boom", "first"]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("cascades dispose and AbortSignal through nested derived contexts", () => {
    const root = createRootContext();
    const childA = root.derive();
    const childB = root.derive();
    const grandChild = childA.derive();

    const events: string[] = [];
    root.defer(() => events.push("root"));
    childA.defer(() => events.push("childA"));
    childB.defer(() => events.push("childB"));
    grandChild.defer(() => events.push("grandChild"));

    const abortEvents: string[] = [];
    root.signal.addEventListener("abort", () => abortEvents.push("root"));
    childA.signal.addEventListener("abort", () => abortEvents.push("childA"));
    grandChild.signal.addEventListener("abort", () => abortEvents.push("grandChild"));

    root.dispose();

    expect(root.signal.aborted).toBe(true);
    expect(childA.signal.aborted).toBe(true);
    expect(childB.signal.aborted).toBe(true);
    expect(grandChild.signal.aborted).toBe(true);
    expect(events).toEqual(["childB", "grandChild", "childA", "root"]);
    expect(abortEvents).toEqual(["root", "childA", "grandChild"]);

    // Deriving from an already-disposed context returns an already-aborted context
    const deadChild = root.derive();
    expect(deadChild.signal.aborted).toBe(true);
  });

  it("watch tracks source, cleans up previous run via onCleanup, and stops on dispose", () => {
    const ctx = createRootContext();
    const count = signal(1);
    const other = signal(100);
    const log: string[] = [];

    ctx.watch(
      count,
      (val, onCleanup) => {
        // Reading `other.get()` inside watch callback must NOT subscribe to `other`
        log.push(`run:${val}:${other.get()}`);
        onCleanup(() => log.push(`cleanup:${val}`));
      },
      { immediate: true },
    );

    expect(log).toEqual(["run:1:100"]);

    other.set(200);
    expect(log).toEqual(["run:1:100"]);

    count.set(2);
    expect(log).toEqual(["run:1:100", "cleanup:1", "run:2:200"]);

    ctx.dispose();
    expect(log).toEqual(["run:1:100", "cleanup:1", "run:2:200", "cleanup:2"]);

    count.set(3);
    expect(log).toEqual(["run:1:100", "cleanup:1", "run:2:200", "cleanup:2"]);
  });

  it("watch without immediate waits for first change", () => {
    const ctx = createRootContext();
    const a = signal(1);
    const seen: number[] = [];

    ctx.watch(
      () => a.get() * 10,
      (val) => {
        seen.push(val);
      },
    );

    expect(seen).toEqual([]);
    a.set(2);
    expect(seen).toEqual([20]);
    ctx.dispose();
  });

  it("resource aborts stale in-flight requests on rapid source changes and prevents races", async () => {
    const ctx = createRootContext();
    const query = signal("a");

    const resolvers = new Map<
      string,
      { resolve: (v: string) => void; reject: (e: unknown) => void; signal: AbortSignal }
    >();

    const res = ctx.resource(query, (q, abortSignal) => {
      return new Promise<string>((resolve, reject) => {
        resolvers.set(q, { resolve, reject, signal: abortSignal });
      });
    });

    expect(res.loading.get()).toBe(true);
    expect(res.data.get()).toBeUndefined();
    expect(resolvers.get("a")!.signal.aborted).toBe(false);

    // Rapidly change query before "a" finishes
    query.set("ab");
    expect(resolvers.get("a")!.signal.aborted).toBe(true);
    expect(resolvers.get("ab")!.signal.aborted).toBe(false);

    // Resolve the newer request "ab" first
    resolvers.get("ab")!.resolve("result:ab");
    await Promise.resolve();
    expect(res.loading.get()).toBe(false);
    expect(res.data.get()).toBe("result:ab");
    expect(res.err.get()).toBeUndefined();

    // Now resolve the stale request "a" late — must NOT overwrite "result:ab"
    resolvers.get("a")!.resolve("result:a");
    await Promise.resolve();
    expect(res.data.get()).toBe("result:ab");

    // Test reload() and error handling
    res.reload();
    expect(res.loading.get()).toBe(true);
    resolvers.get("ab")!.reject(new Error("network down"));
    await Promise.resolve();
    expect(res.loading.get()).toBe(false);
    expect(res.err.get()?.message).toBe("network down");

    // Test dispose aborts in-flight request
    res.reload();
    const inflightSignal = resolvers.get("ab")!.signal;
    expect(inflightSignal.aborted).toBe(false);
    ctx.dispose();
    expect(inflightSignal.aborted).toBe(true);
  });

  it("resource with null source fetches once and supports reload()", async () => {
    const ctx = createRootContext();
    let count = 0;

    const res = ctx.resource(null, async (_val, _sig) => {
      count += 1;
      return `v${count}`;
    });

    await Promise.resolve();
    expect(res.data.get()).toBe("v1");
    expect(res.loading.get()).toBe(false);

    res.reload();
    await Promise.resolve();
    expect(res.data.get()).toBe("v2");

    ctx.dispose();
  });

  it("handles synchronous resource throw, non-Error rejection, and late onMount / disposed calls", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = createRootContext();

    // Synchronous throw inside fetcher sets err and clears loading
    const syncErrRes = ctx.resource(null, () => {
      throw "sync-failure";
    });
    expect(syncErrRes.loading.get()).toBe(false);
    expect(syncErrRes.err.get()?.message).toBe("sync-failure");

    // Non-Error async rejection wraps in Error
    const asyncErrRes = ctx.resource(null, () => Promise.reject("async-failure"));
    await Promise.resolve();
    expect(asyncErrRes.loading.get()).toBe(false);
    expect(asyncErrRes.err.get()?.message).toBe("async-failure");

    // onMount without ErrorBoundary logs error instead of crashing mount
    let mountedRuns = 0;
    ctx.onMount(() => {
      mountedRuns += 1;
      throw new Error("unhandled-mount-err");
    });
    flushContextMounts(ctx);
    expect(mountedRuns).toBe(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    // Registering onMount AFTER already mounted runs immediately (and isolates errors)
    ctx.onMount(() => {
      mountedRuns += 1;
      throw new Error("late-mount-err");
    });
    expect(mountedRuns).toBe(2);
    expect(errorSpy).toHaveBeenCalledTimes(2);

    // Late watch/onMount on disposed context are safe no-ops and emit a warning
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = signal(1);
    let watched = 0;
    ctx.dispose();
    const stop = ctx.watch(a, () => {
      watched += 1;
    }, { immediate: true });
    stop();
    ctx.onMount(() => {
      mountedRuns += 1;
    });
    a.set(2);
    expect(watched).toBe(0);
    expect(mountedRuns).toBe(2);
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[0][0]).toContain("ctx.watch()");
    expect(warnSpy.mock.calls[1][0]).toContain("ctx.onMount()");

    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("watch with flush: 'post' runs after all sync watchers even when registered first", () => {
    const ctx = createRootContext();
    const a = signal(1);
    const b = signal("x");
    const log: string[] = [];

    // Register post watchers BEFORE sync watchers
    ctx.watch(
      a,
      (v) => {
        log.push(`post-a1:${v}`);
        if (v === 2) b.set("y");
      },
      { flush: "post" },
    );
    ctx.watch(
      a,
      (v) => {
        log.push(`post-a2:${v},b=${b.peek()}`);
      },
      { flush: "post" },
    );
    ctx.watch(a, (v) => log.push(`sync-a:${v}`));
    ctx.watch(b, (v) => log.push(`sync-b:${v}`));

    a.set(2);

    // sync-a runs first, then post-a1 writes b="y", so sync-b must drain
    // BEFORE post-a2 runs!
    expect(log).toEqual([
      "sync-a:2",
      "post-a1:2",
      "sync-b:y",
      "post-a2:2,b=y",
    ]);

    ctx.dispose();
  });

  it("watch with flush: 'post' coalesces inside batch() and supports immediate: true synchronously", () => {
    const ctx = createRootContext();
    const count = signal(10);
    const log: string[] = [];

    ctx.watch(count, (v) => log.push(`post:${v}`), { immediate: true, flush: "post" });
    ctx.watch(count, (v) => log.push(`sync:${v}`));

    expect(log).toEqual(["post:10"]);

    batch(() => {
      count.set(11);
      count.set(12);
      expect(log).toEqual(["post:10"]);
    });

    expect(log).toEqual(["post:10", "sync:12", "post:12"]);
    ctx.dispose();
  });

  it("detects infinite reactive cycles involving flush: 'post' watchers", () => {
    const ctx = createRootContext();
    const count = signal(0);

    ctx.watch(
      count,
      (v) => {
        count.set(v + 1);
      },
      { flush: "post" },
    );

    expect(() => count.set(1)).toThrow(/infinite reactive update cycle/);
    ctx.dispose();
  });
});
