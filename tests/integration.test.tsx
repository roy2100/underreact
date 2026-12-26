import { describe, expect, it } from "vitest";
import { For, mount, signal, type Context } from "underreact";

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
});
