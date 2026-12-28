import { describe, expect, it } from "vitest";
import { ErrorBoundary, For, mount, signal, type Context } from "underreact";

describe("integration: full component tree lifecycle without leaks", () => {
  it("cleans up all nested listeners, watchers, resources, and list items on unmount", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const query = signal("init");
    const openModal = signal(true);
    const items = signal([
      { id: 1, title: "One" },
      { id: 2, title: "Two" },
    ]);

    let keydownCount = 0;
    let watchCleanupCount = 0;
    let itemDisposedCount = 0;
    let fetchAborted = false;

    function Modal(_props: Record<string, never>, ctx: Context) {
      const onKeyDown = () => {
        keydownCount += 1;
      };
      window.addEventListener("keydown", onKeyDown);
      ctx.defer(() => window.removeEventListener("keydown", onKeyDown));
      return <div class="modal">Modal</div>;
    }

    function App(_props: Record<string, never>, ctx: Context) {
      ctx.watch(
        query,
        (_val, onCleanup) => {
          onCleanup(() => {
            watchCleanupCount += 1;
          });
        },
        { immediate: true },
      );

      const res = ctx.resource(query, (_q, abortSignal) => {
        abortSignal.addEventListener("abort", () => {
          fetchAborted = true;
        });
        return new Promise<string>(() => {
          // intentionally pending to verify abort on unmount
        });
      });

      return (
        <main>
          <span class="status">{() => (res.loading.get() ? "loading" : "idle")}</span>
          <ul>
            <For each={items} key={(it) => it.id}>
              {(it, itemCtx) => {
                itemCtx.defer(() => {
                  itemDisposedCount += 1;
                });
                return <li>{() => it.get().title}</li>;
              }}
            </For>
          </ul>
          {() => (openModal.get() ? <Modal /> : null)}
        </main>
      );
    }

    const unmount = mount(container, App);
    expect(container.querySelector(".status")!.textContent).toBe("loading");
    expect(container.querySelector(".modal")).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(keydownCount).toBe(1);

    // Close modal -> removes window listener
    openModal.set(false);
    expect(container.querySelector(".modal")).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(keydownCount).toBe(1);

    // Unmount entire tree -> cleans up watcher, aborts resource, disposes all list items
    unmount();
    expect(watchCleanupCount).toBe(1);
    expect(fetchAborted).toBe(true);
    expect(itemDisposedCount).toBe(2);
    expect(container.innerHTML).toBe("");

    // Mutating signals after unmount causes zero errors or side effects
    query.set("after-unmount");
    items.set([{ id: 3, title: "Three" }]);
    expect(container.innerHTML).toBe("");

    container.remove();
  });

  it("ctx.watch with flush: 'post' observes updated DOM synchronously after <For> updates", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const items = signal(["a", "b"]);
    const observedCounts: number[] = [];
    const observedConnected: boolean[] = [];

    function List(_props: Record<string, never>, ctx: Context) {
      let ulEl: HTMLUListElement | null = null;
      const measure = () => {
        observedConnected.push(Boolean(ulEl?.isConnected));
        observedCounts.push(ulEl?.children.length ?? -1);
      };

      // Pair ctx.onMount for initial DOM read with flush: "post" for reactive updates.
      ctx.onMount(measure);
      ctx.watch(items, measure, { flush: "post" });

      return (
        <ul ref={(el) => { ulEl = el; }}>
          <For each={items} key={(it) => it}>
            {(it) => <li>{it}</li>}
          </For>
        </ul>
      );
    }

    const unmount = mount(container, List);
    expect(observedConnected).toEqual([true]);
    expect(observedCounts).toEqual([2]);

    items.set(["a", "b", "c", "d"]);
    expect(observedConnected).toEqual([true, true]);
    expect(observedCounts).toEqual([2, 4]);

    unmount();
    container.remove();
  });

  it("routes errors in flush: 'post' watchers to ErrorBoundary", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const trigger = signal(false);

    function Boom(_props: Record<string, never>, ctx: Context) {
      ctx.watch(
        trigger,
        (on) => {
          if (on) throw new Error("post-watch-boom");
        },
        { flush: "post" },
      );
      return <div class="ok">{() => (trigger.get() ? "on" : "off")}</div>;
    }

    const unmount = mount(
      container,
      <ErrorBoundary fallback={(err) => <div class="err">{String(err)}</div>}>
        <Boom />
      </ErrorBoundary>,
    );

    expect(container.querySelector(".ok")?.textContent).toBe("off");

    trigger.set(true);
    expect(container.querySelector(".err")?.textContent).toContain("post-watch-boom");

    unmount();
    container.remove();
  });
});
