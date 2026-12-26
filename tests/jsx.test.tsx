import { describe, expect, it, vi } from "vitest";
import { For, mount, signal, type Context } from "underreact";

function createContainer(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

describe("JSX runtime & DOM bindings", () => {
  it("supports (props, ctx) components, Signal and thunk bindings, events, and refs", () => {
    const container = createContainer();
    const count = signal(0);
    const active = signal(false);
    let btnEl: HTMLButtonElement | null = null;

    function Counter(props: { label: string }, _ctx: Context) {
      return (
        <div
          class={() => (active.get() ? "box active" : "box")}
          style={() => ({ opacity: active.get() ? "1" : "0.5" })}
        >
          <span class="label">{props.label}</span>
          <span class="direct">{count}</span>
          <span class="doubled">{() => count.get() * 2}</span>
          <button
            ref={(el) => {
              btnEl = el;
            }}
            onClick={() => count.update((n) => n + 1)}
          >
            Inc
          </button>
        </div>
      );
    }

    const unmount = mount(container, <Counter label="Clicks" />);

    expect(btnEl).toBeInstanceOf(HTMLButtonElement);
    expect(container.querySelector(".label")!.textContent).toBe("Clicks");
    expect(container.querySelector(".direct")!.textContent).toBe("0");
    expect(container.querySelector(".doubled")!.textContent).toBe("0");
    expect(container.querySelector(".box")!.className).toBe("box");

    // Verify in-place Text node reuse on primitive signal update
    const directTextNode = container.querySelector(".direct")!.firstChild;
    btnEl!.click();
    expect(container.querySelector(".direct")!.textContent).toBe("1");
    expect(container.querySelector(".doubled")!.textContent).toBe("2");
    expect(container.querySelector(".direct")!.firstChild).toBe(directTextNode);

    active.set(true);
    expect(container.querySelector("div")!.className).toBe("box active");
    expect((container.querySelector("div") as HTMLElement).style.opacity).toBe("1");

    unmount();
    expect(container.innerHTML).toBe("");
    container.remove();
  });

  it("disposes old branch context (timers, AbortSignal, defers) before mounting new branch", () => {
    const container = createContainer();
    const showA = signal(true);
    const events: string[] = [];
    let aAbortSignal: AbortSignal | null = null;
    const clearSpy = vi.fn();

    function BranchA(_props: Record<string, never>, ctx: Context) {
      events.push("mount:A");
      aAbortSignal = ctx.signal;
      const timerId = setInterval(() => {}, 1000);
      ctx.defer(() => {
        clearInterval(timerId);
        clearSpy();
        events.push("dispose:A");
      });
      return <div class="a">A</div>;
    }

    function BranchB(_props: Record<string, never>, ctx: Context) {
      events.push("mount:B");
      ctx.defer(() => events.push("dispose:B"));
      return <div class="b">B</div>;
    }

    function App(_props: Record<string, never>, _ctx: Context) {
      return <div>{() => (showA.get() ? <BranchA /> : <BranchB />)}</div>;
    }

    const unmount = mount(container, App);
    expect(container.querySelector(".a")?.textContent).toBe("A");
    expect(aAbortSignal!.aborted).toBe(false);
    expect(events).toEqual(["mount:A"]);

    showA.set(false);
    expect(aAbortSignal!.aborted).toBe(true);
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".a")).toBeNull();
    expect(container.querySelector(".b")?.textContent).toBe("B");
    expect(events).toEqual(["mount:A", "dispose:A", "mount:B"]);

    unmount();
    expect(events).toEqual(["mount:A", "dispose:A", "mount:B", "dispose:B"]);
    container.remove();
  });

  it("creates SVG elements with proper SVG namespaceURI", () => {
    const container = createContainer();
    const stroke = signal("currentColor");

    function Icon(_props: Record<string, never>, _ctx: Context) {
      return (
        <svg viewBox="0 0 24 24" class="icon">
          <g>
            <path d="M0 0 L10 10" stroke={stroke} />
          </g>
        </svg>
      );
    }

    const unmount = mount(container, <Icon />);
    const svg = container.querySelector("svg")!;
    const g = container.querySelector("g")!;
    const path = container.querySelector("path")!;

    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(g.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(path.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("class")).toBe("icon");
    expect(path.getAttribute("stroke")).toBe("currentColor");

    stroke.set("#ff0000");
    expect(path.getAttribute("stroke")).toBe("#ff0000");

    unmount();
    container.remove();
  });

  it("protects controlled input cursor by skipping redundant value writes", () => {
    const container = createContainer();
    const query = signal("hello");
    let inputEl: HTMLInputElement | null = null;

    function SearchBox(_props: Record<string, never>, _ctx: Context) {
      return (
        <input
          ref={(el) => {
            inputEl = el;
          }}
          value={query}
          onInput={(e) => query.set((e.target as HTMLInputElement).value)}
        />
      );
    }

    const unmount = mount(container, <SearchBox />);
    expect(inputEl!.value).toBe("hello");

    const valueSetterSpy = vi.spyOn(HTMLInputElement.prototype, "value", "set");
    // Simulate typing in the middle where DOM already has the same value
    inputEl!.value = "heXllo";
    valueSetterSpy.mockClear();

    inputEl!.dispatchEvent(new Event("input"));
    expect(query.get()).toBe("heXllo");
    // Since el.value already equals "heXllo", binding must NOT overwrite el.value
    expect(valueSetterSpy).not.toHaveBeenCalled();

    // External programmatic update should write el.value once
    query.set("reset");
    expect(valueSetterSpy).toHaveBeenCalledTimes(1);
    expect(inputEl!.value).toBe("reset");

    valueSetterSpy.mockRestore();
    unmount();
    container.remove();
  });

  it("reuses DOM nodes in keyed <For> and disposes only removed item contexts", () => {
    const container = createContainer();
    interface Item {
      id: string;
      label: string;
    }
    const items = signal<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
    ]);
    const disposedIds: string[] = [];

    function ListApp(_props: Record<string, never>, _ctx: Context) {
      return (
        <ul>
          <For each={items} key={(item) => item.id}>
            {(item, itemCtx) => {
              itemCtx.defer(() => disposedIds.push(item.id));
              return <li data-id={item.id}>{item.label}</li>;
            }}
          </For>
        </ul>
      );
    }

    const unmount = mount(container, ListApp);
    const liA = container.querySelector('li[data-id="a"]')!;
    const liB = container.querySelector('li[data-id="b"]')!;
    const liC = container.querySelector('li[data-id="c"]')!;

    // Reorder + insert "d" + remove "b"
    items.set([
      { id: "c", label: "Gamma" },
      { id: "d", label: "Delta" },
      { id: "a", label: "Alpha" },
    ]);

    const currentLis = Array.from(container.querySelectorAll("li"));
    expect(currentLis.map((el) => el.getAttribute("data-id"))).toEqual(["c", "d", "a"]);
    // Surviving DOM nodes are strictly identical references
    expect(currentLis[0]).toBe(liC);
    expect(currentLis[2]).toBe(liA);
    expect(container.contains(liB)).toBe(false);
    // Only removed item "b" was disposed
    expect(disposedIds).toEqual(["b"]);

    unmount();
    expect(disposedIds.sort()).toEqual(["a", "b", "c", "d"]);
    container.remove();
  });
});
