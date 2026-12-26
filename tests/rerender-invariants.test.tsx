import { describe, expect, it } from "vitest";
import { batch, computed, For, mount, signal, type Context } from "../src/index";

function createContainer(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

describe("underreact zero-rerender & dependency-isolation invariants", () => {
  it("isolates nested reactive branches so inner updates never recreate outer DOM or scroll state", () => {
    const container = createContainer();
    const tab = signal<"a" | "b">("a");
    const selectedId = signal("row-1");
    let outerBranchRuns = 0;
    let innerBranchRuns = 0;
    let childMountRuns = 0;

    function Panel(_props: Record<string, never>, _ctx: Context) {
      childMountRuns += 1;
      return (
        <div class="scroll-box">
          <div class="detail">
            {() => {
              innerBranchRuns += 1;
              const id = selectedId.get();
              return <span class="selected-label">{id}</span>;
            }}
          </div>
        </div>
      );
    }

    const unmount = mount(
      container,
      <div class="shell">
        {() => {
          outerBranchRuns += 1;
          return tab.get() === "a" ? <Panel /> : <div class="other">B</div>;
        }}
      </div>,
    );

    const scrollBox = container.querySelector(".scroll-box") as HTMLDivElement;
    scrollBox.scrollTop = 420;
    expect(outerBranchRuns).toBe(1);
    expect(childMountRuns).toBe(1);
    expect(innerBranchRuns).toBe(1);

    // Updating inner signal must ONLY re-run inner branch; outer DOM & scrollTop remain untouched
    selectedId.set("row-2");
    selectedId.set("row-3");

    expect(outerBranchRuns).toBe(1);
    expect(childMountRuns).toBe(1);
    expect(innerBranchRuns).toBe(3);
    expect(container.querySelector(".scroll-box")).toBe(scrollBox);
    expect(scrollBox.scrollTop).toBe(420);
    expect(container.querySelector(".selected-label")?.textContent).toBe("row-3");

    unmount();
    container.remove();
  });

  it("does not leak dependencies when ref callbacks write signals observed by ctx.watch", () => {
    const container = createContainer();
    const view = signal<"empty" | "workspace">("empty");
    const selectedItem = signal("item-1");
    const extraData = signal("v1");
    let workspaceBranchRuns = 0;
    let watchRuns = 0;

    function VirtualListPane(_props: Record<string, never>, ctx: Context) {
      const scrollEl = signal<HTMLDivElement | null>(null);

      // Mirrors createVirtualizer pattern: ref sets scrollEl, ctx.watch reads scrollEl + other signals
      ctx.watch(
        () => ({ el: scrollEl.get(), sel: selectedItem.get(), data: extraData.get() }),
        ({ el }) => {
          if (el) {
            watchRuns += 1;
          }
        },
        { immediate: true },
      );

      ctx.onMount(() => {
        // Also reading signals inside onMount must never leak to enclosing branch
        selectedItem.get();
        extraData.get();
      });

      return (
        <div
          class="virtual-list"
          ref={(el) => {
            scrollEl.set(el);
          }}
        >
          <span class="active-item">{selectedItem}</span>
        </div>
      );
    }

    const unmount = mount(
      container,
      <div>
        {() => {
          workspaceBranchRuns += 1;
          return view.get() === "workspace" ? <VirtualListPane /> : <div class="empty" />;
        }}
      </div>,
    );

    expect(workspaceBranchRuns).toBe(1);

    // Transition into workspace branch
    view.set("workspace");
    expect(workspaceBranchRuns).toBe(2);
    expect(watchRuns).toBe(1);

    const listEl = container.querySelector(".virtual-list") as HTMLDivElement;
    listEl.scrollTop = 600;

    // Subsequent updates to signals read inside ref/watch/onMount must NOT re-run outer branch
    selectedItem.set("item-2");
    extraData.set("v2");
    selectedItem.set("item-3");

    expect(workspaceBranchRuns).toBe(2);
    expect(container.querySelector(".virtual-list")).toBe(listEl);
    expect(listEl.scrollTop).toBe(600);
    expect(container.querySelector(".active-item")?.textContent).toBe("item-3");

    unmount();
    container.remove();
  });

  it("isolates ctx.watch(immediate) and ctx.resource inside dynamically mounted components", async () => {
    const container = createContainer();
    const open = signal(false);
    const query = signal("alpha");
    let outerBranchRuns = 0;

    function SearchPane(_props: Record<string, never>, ctx: Context) {
      const res = ctx.resource(query, async (q) => `result:${q}`);
      return (
        <div class="search-pane">
          <span class="res">{() => res.data.get() ?? "loading"}</span>
        </div>
      );
    }

    const unmount = mount(
      container,
      <div>
        {() => {
          outerBranchRuns += 1;
          return open.get() ? <SearchPane /> : null;
        }}
      </div>,
    );

    expect(outerBranchRuns).toBe(1);
    open.set(true);
    expect(outerBranchRuns).toBe(2);

    const paneEl = container.querySelector(".search-pane");
    expect(paneEl).not.toBeNull();

    await Promise.resolve();
    await Promise.resolve();
    expect(container.querySelector(".res")?.textContent).toBe("result:alpha");

    query.set("beta");
    await Promise.resolve();
    await Promise.resolve();

    expect(outerBranchRuns).toBe(2);
    expect(container.querySelector(".search-pane")).toBe(paneEl);
    expect(container.querySelector(".res")?.textContent).toBe("result:beta");

    unmount();
    container.remove();
  });

  it("keeps surviving <For> DOM nodes intact and isolates itemCtx onMount/defer from outer branches", () => {
    const container = createContainer();
    const showList = signal(false);
    const items = signal([
      { id: "1", name: "One" },
      { id: "2", name: "Two" },
      { id: "3", name: "Three" },
    ]);
    const selectedId = signal("1");
    let outerBranchRuns = 0;
    let itemFactoryCalls = 0;

    function ListView(_props: Record<string, never>, _ctx: Context) {
      return (
        <div class="list">
          <For each={items} key={(it) => it.id}>
            {(itemSig, itemCtx) => {
              itemFactoryCalls += 1;
              const id = itemSig.peek().id;
              itemCtx.onMount(() => {
                selectedId.get();
              });
              itemCtx.defer(() => {
                selectedId.get();
              });
              return (
                <div
                  class={() => `row${selectedId.get() === id ? " selected" : ""}`}
                  data-id={id}
                >
                  {() => itemSig.get().name}
                </div>
              );
            }}
          </For>
        </div>
      );
    }

    const unmount = mount(
      container,
      <div>
        {() => {
          outerBranchRuns += 1;
          return showList.get() ? <ListView /> : null;
        }}
      </div>,
    );

    showList.set(true);
    expect(outerBranchRuns).toBe(2);
    expect(itemFactoryCalls).toBe(3);

    const listEl = container.querySelector(".list")!;
    const row1 = container.querySelector('[data-id="1"]')!;
    const row2 = container.querySelector('[data-id="2"]')!;

    // Changing selection updates className in place without recreating list or rows
    selectedId.set("2");
    selectedId.set("3");
    expect(outerBranchRuns).toBe(2);
    expect(itemFactoryCalls).toBe(3);
    expect(container.querySelector(".list")).toBe(listEl);
    expect(container.querySelector('[data-id="1"]')).toBe(row1);
    expect(container.querySelector('[data-id="2"]')).toBe(row2);
    expect(row2.className).toBe("row");

    // Reordering + updating label reuses surviving row DOM nodes and only creates new key
    items.set([
      { id: "2", name: "Two Updated" },
      { id: "4", name: "Four" },
      { id: "1", name: "One" },
    ]);
    expect(outerBranchRuns).toBe(2);
    expect(itemFactoryCalls).toBe(4);
    expect(container.querySelector('[data-id="1"]')).toBe(row1);
    expect(container.querySelector('[data-id="2"]')).toBe(row2);
    expect(row2.textContent).toBe("Two Updated");

    unmount();
    container.remove();
  });

  it("updates reactive attributes/styles in place without replacing the element or re-running parent component", () => {
    const container = createContainer();
    const active = signal(false);
    const width = signal(240);
    let componentRuns = 0;

    function ResizableRow(_props: Record<string, never>, _ctx: Context) {
      componentRuns += 1;
      return (
        <div
          className={() => `pane${active.get() ? " active" : ""}`}
          style={() => ({ width: `${width.get()}px` })}
          aria-selected={active}
        >
          Static text
        </div>
      );
    }

    const unmount = mount(container, ResizableRow);
    const el = container.firstElementChild as HTMLDivElement;

    for (let i = 0; i < 10; i += 1) {
      active.set(i % 2 === 0);
      width.set(240 + i * 10);
    }

    expect(componentRuns).toBe(1);
    expect(container.firstElementChild).toBe(el);
    expect(el.style.width).toBe("330px");
    expect(el.className).toBe("pane");

    unmount();
    container.remove();
  });

  it("coalesces multi-signal updates inside batch() so derived branches evaluate once without unmount flicker", () => {
    const container = createContainer();
    const activeRepo = signal("/repo-a");
    const activityOpen = signal(false);
    const viewState = computed(() => {
      if (activityOpen.get()) return "activity";
      if (!activeRepo.get()) return "empty";
      return "workspace";
    });

    let branchRuns = 0;
    let disposeCount = 0;

    function Workspace(_props: Record<string, never>, ctx: Context) {
      ctx.defer(() => {
        disposeCount += 1;
      });
      return <main class="workspace">{activeRepo}</main>;
    }

    const unmount = mount(
      container,
      <div>
        {() => {
          branchRuns += 1;
          const s = viewState.get();
          if (s === "activity") return <div class="activity" />;
          if (s === "empty") return <div class="empty" />;
          return <Workspace />;
        }}
      </div>,
    );

    const wsEl = container.querySelector(".workspace")!;
    expect(branchRuns).toBe(1);
    expect(disposeCount).toBe(0);

    // Switching repo inside batch while keeping viewState === "workspace" must NOT remount Workspace
    batch(() => {
      activityOpen.set(false);
      activeRepo.set("/repo-b");
    });

    expect(branchRuns).toBe(1);
    expect(disposeCount).toBe(0);
    expect(container.querySelector(".workspace")).toBe(wsEl);
    expect(wsEl.textContent).toBe("/repo-b");

    // Toggling activityOpen true -> false within a single batch must be a no-op for the branch
    batch(() => {
      activityOpen.set(true);
      activityOpen.set(false);
    });

    expect(branchRuns).toBe(1);
    expect(disposeCount).toBe(0);
    expect(container.querySelector(".workspace")).toBe(wsEl);

    unmount();
    expect(disposeCount).toBe(1);
    container.remove();
  });

  it("removes dynamically updated inner reactive and <For> nodes cleanly when an outer branch re-runs", () => {
    const container = createContainer();
    const outer = signal("file-a");
    const inner = signal("v1");
    const items = signal(["x"]);

    function NestedChild(_props: Record<string, never>, _ctx: Context) {
      return (
        <>
          {() => {
            const label = `${outer.get()}:${inner.get()}`;
            return <div class="nested-view">{label}</div>;
          }}
        </>
      );
    }

    function NestedForChild(_props: Record<string, never>, _ctx: Context) {
      return (
        <For each={items} key={(k) => k}>
          {(k) => <span class="for-chip">{k}</span>}
        </For>
      );
    }

    const unmount = mount(
      container,
      <div class="host">
        {() => {
          const cur = outer.get();
          return (
            <>
              <NestedChild />
              {cur === "file-a" ? <NestedForChild /> : null}
            </>
          );
        }}
      </div>,
    );

    expect(container.querySelectorAll(".nested-view")).toHaveLength(1);
    expect(container.querySelectorAll(".for-chip")).toHaveLength(1);

    // Mutate inner reactive branch and inner <For> BEFORE outer branch re-runs
    inner.set("v2");
    items.set(["x", "y", "z"]);
    expect(container.querySelectorAll(".nested-view")).toHaveLength(1);
    expect(container.querySelector(".nested-view")?.textContent).toBe("file-a:v2");
    expect(container.querySelectorAll(".for-chip")).toHaveLength(3);

    // Now re-run outer branch: zero zombie nodes may remain!
    outer.set("file-b");
    expect(container.querySelectorAll(".nested-view")).toHaveLength(1);
    expect(container.querySelector(".nested-view")?.textContent).toBe("file-b:v2");
    expect(container.querySelectorAll(".for-chip")).toHaveLength(0);

    unmount();
    expect(container.querySelectorAll(".nested-view")).toHaveLength(0);
    container.remove();
  });

  it("serializes boolean values as 'true'/'false' for aria-* and enumerated HTML attributes", () => {
    const container = createContainer();
    const selected = signal(true);
    const draggable = signal(false);

    const unmount = mount(
      container,
      <div
        role="option"
        aria-selected={selected}
        aria-expanded={false}
        draggable={draggable}
      />,
    );

    const el = container.firstElementChild as HTMLElement;
    expect(el.getAttribute("aria-selected")).toBe("true");
    expect(el.getAttribute("aria-expanded")).toBe("false");
    expect(el.getAttribute("draggable")).toBe("false");

    selected.set(false);
    draggable.set(true);
    expect(el.getAttribute("aria-selected")).toBe("false");
    expect(el.getAttribute("draggable")).toBe("true");

    unmount();
    container.remove();
  });
});
