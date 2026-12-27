import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary, For, mount, signal, type Context } from "underreact";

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
              const id = item.peek().id;
              itemCtx.defer(() => disposedIds.push(id));
              return <li data-id={id}>{() => item.get().label}</li>;
            }}
          </For>
        </ul>
      );
    }

    const unmount = mount(container, ListApp);
    const liA = container.querySelector('li[data-id="a"]')!;
    const liB = container.querySelector('li[data-id="b"]')!;
    const liC = container.querySelector('li[data-id="c"]')!;

    // Reorder + insert "d" + remove "b" + update "a" label in place
    items.set([
      { id: "c", label: "Gamma" },
      { id: "d", label: "Delta" },
      { id: "a", label: "Alpha Updated" },
    ]);

    const currentLis = Array.from(container.querySelectorAll("li"));
    expect(currentLis.map((el) => el.getAttribute("data-id"))).toEqual(["c", "d", "a"]);
    // Surviving DOM nodes are strictly identical references AND updated in place via item signal
    expect(currentLis[0]).toBe(liC);
    expect(currentLis[2]).toBe(liA);
    expect(liA.textContent).toBe("Alpha Updated");
    expect(container.contains(liB)).toBe(false);
    // Only removed item "b" was disposed
    expect(disposedIds).toEqual(["b"]);

    unmount();
    expect(disposedIds.sort()).toEqual(["a", "b", "c", "d"]);
    container.remove();
  });

  it("cleans up removed CSS properties on reactive style objects", () => {
    const container = createContainer();
    const mode = signal<"a" | "b">("a");

    const unmount = mount(
      container,
      <div
        style={() =>
          mode.get() === "a"
            ? { color: "red", fontWeight: "bold" }
            : { backgroundColor: "blue" }
        }
      />,
    );

    const div = container.firstElementChild as HTMLElement;
    expect(div.style.color).toBe("red");
    expect(div.style.fontWeight).toBe("bold");

    mode.set("b");
    expect(div.style.color).toBe("");
    expect(div.style.fontWeight).toBe("");
    expect(div.style.backgroundColor).toBe("blue");

    unmount();
    container.remove();
  });

  it("runs ctx.onMount after nodes are connected to the live DOM", () => {
    const container = createContainer();
    const show = signal(false);
    const connectedLog: boolean[] = [];

    function Child(_props: Record<string, never>, ctx: Context) {
      let el: HTMLInputElement | null = null;
      ctx.onMount(() => {
        connectedLog.push(Boolean(el?.isConnected));
      });
      return (
        <input
          ref={(node) => {
            el = node;
          }}
        />
      );
    }

    function App(_props: Record<string, never>, ctx: Context) {
      let rootEl: HTMLDivElement | null = null;
      ctx.onMount(() => {
        connectedLog.push(Boolean(rootEl?.isConnected));
      });
      return (
        <div
          ref={(node) => {
            rootEl = node;
          }}
        >
          {() => (show.get() ? <Child /> : null)}
        </div>
      );
    }

    const unmount = mount(container, App);
    expect(connectedLog).toEqual([true]);

    show.set(true);
    expect(connectedLog).toEqual([true, true]);

    unmount();
    container.remove();
  });

  it("runs root defers before detaching root DOM nodes on unmount", () => {
    const container = createContainer();
    const events: string[] = [];
    let rootEl: HTMLDivElement | null = null;

    function App(_props: Record<string, never>, ctx: Context) {
      ctx.defer(() => {
        events.push(`app:${Boolean(rootEl?.isConnected)}`);
      });
      return (
        <div
          ref={(node) => {
            rootEl = node;
          }}
        >
          root
        </div>
      );
    }

    const unmountApp = mount(container, App);
    unmountApp();
    expect(events).toEqual(["app:true"]);
    expect(container.childNodes.length).toBe(0);

    // JSX element roots bind listeners/effects directly on rootCtx; they must
    // tear down before the root DOM node is removed from the container.
    let btnEl!: HTMLButtonElement;
    const unmountEl = mount(
      container,
      <button
        ref={(node) => {
          btnEl = node;
          const origRemoveListener = node.removeEventListener.bind(node);
          node.removeEventListener = (...args: Parameters<typeof node.removeEventListener>) => {
            events.push(`removeListener:${node.isConnected}`);
            return origRemoveListener(...args);
          };
        }}
        onClick={() => {}}
      >
        click
      </button>,
    );
    unmountEl();
    expect(btnEl.isConnected).toBe(false);
    expect(events).toEqual(["app:true", "removeListener:true"]);
    expect(container.childNodes.length).toBe(0);
    container.remove();
  });

  it("ErrorBoundary catches render errors, disposes leaked child ctx, and supports reset()", () => {
    const container = createContainer();
    let shouldCrash = true;
    const cleanedUp: string[] = [];

    function CrashyPanel(_props: Record<string, never>, ctx: Context) {
      ctx.defer(() => cleanedUp.push("crashy-partial"));
      if (shouldCrash) {
        throw new Error("corrupted payload");
      }
      return <div class="ok">Recovered!</div>;
    }

    const unmount = mount(
      container,
      <ErrorBoundary
        fallback={(err, reset) => (
          <div class="fallback">
            <span>{err.message}</span>
            <button class="retry" onClick={reset}>
              Retry
            </button>
          </div>
        )}
      >
        <CrashyPanel />
      </ErrorBoundary>,
    );

    expect(container.querySelector(".fallback span")?.textContent).toBe("corrupted payload");
    // Partial defer registered before throw must have been cleaned up immediately
    expect(cleanedUp).toEqual(["crashy-partial"]);

    shouldCrash = false;
    (container.querySelector(".retry") as HTMLButtonElement).click();

    expect(container.querySelector(".fallback")).toBeNull();
    expect(container.querySelector(".ok")?.textContent).toBe("Recovered!");

    unmount();
    expect(cleanedUp).toEqual(["crashy-partial", "crashy-partial"]);
    container.remove();
  });

  it("does not leak signals read in ctx.onMount or ctx.defer into enclosing reactive branches", () => {
    const container = createContainer();
    const show = signal(false);
    const inner = signal(0);
    let branchRuns = 0;

    function InnerChild(_props: Record<string, never>, ctx: Context) {
      ctx.onMount(() => {
        inner.get();
      });
      ctx.defer(() => {
        inner.get();
      });
      return <div class="inner">{inner}</div>;
    }

    const unmount = mount(
      container,
      <div>
        {() => {
          branchRuns += 1;
          return show.get() ? <InnerChild /> : null;
        }}
      </div>,
    );

    expect(branchRuns).toBe(1);
    show.set(true);
    expect(branchRuns).toBe(2);
    const innerEl = container.querySelector(".inner");
    expect(innerEl).not.toBeNull();

    // Updating `inner` must NOT re-run the outer branch or recreate `.inner`
    inner.set(1);
    inner.set(2);
    expect(branchRuns).toBe(2);
    expect(container.querySelector(".inner")).toBe(innerEl);
    expect(innerEl!.textContent).toBe("2");

    unmount();
    container.remove();
  });

  it("supports comprehensive HTML/SVG intrinsic elements, native DOM events, and enumerated/boolean attrs", () => {
    const container = createContainer();
    const events: string[] = [];
    let videoEl: HTMLVideoElement | null = null;
    let timeEl: HTMLTimeElement | null = null;
    let detailsEl: HTMLDetailsElement | null = null;
    let inputEl: HTMLInputElement | null = null;

    const unmount = mount(
      container,
      <section lang="en" dir="ltr" inert={true} hidden="until-found" aria-live="polite">
        <input
          ref={(el) => {
            inputEl = el;
          }}
          type="search"
          enterKeyHint="search"
          inputMode="search"
          spellCheck={false}
          maxLength={64}
          onCompositionStart={() => events.push("start")}
          onCompositionUpdate={() => events.push("update")}
          onCompositionEnd={() => events.push("end")}
          onBeforeInput={() => events.push("beforeinput")}
        />
        <time
          ref={(el) => {
            timeEl = el;
          }}
          dateTime="2026-12-28"
        >
          Dec 28
        </time>
        <video
          ref={(el) => {
            videoEl = el;
          }}
          playsInline={true}
          controls={true}
          muted={true}
          preload="metadata"
          onTimeUpdate={() => events.push("timeupdate")}
        />
        <details
          ref={(el) => {
            detailsEl = el;
          }}
          open={true}
        >
          <summary>Info</summary>
          <progress value={50} max={100} />
          <meter value={0.6} min={0} max={1} low={0.2} high={0.8} optimum={0.9} />
        </details>
        <svg viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet">
          <defs>
            <clipPath id="clip">
              <rect x={0} y={0} width={24} height={24} rx={4} />
            </clipPath>
            <filter id="blur">
              <feGaussianBlur in="SourceGraphic" stdDeviation={2} />
            </filter>
          </defs>
          <path
            d="M0 0 L24 24"
            stroke="currentColor"
            stroke-width={2}
            stroke-linecap="round"
            fill-rule="evenodd"
            clip-path="url(#clip)"
          />
        </svg>
      </section>,
    );

    const section = container.querySelector("section")!;
    expect(section.getAttribute("hidden")).toBe("until-found");
    expect(section.hasAttribute("inert")).toBe(true);
    expect(inputEl).toBeInstanceOf(HTMLInputElement);
    expect(inputEl!.getAttribute("spellcheck")).toBe("false");
    expect(inputEl!.getAttribute("enterkeyhint")).toBe("search");
    expect(timeEl).toBeInstanceOf(HTMLTimeElement);
    expect(timeEl!.getAttribute("datetime")).toBe("2026-12-28");
    expect(videoEl).toBeInstanceOf(HTMLVideoElement);
    expect(videoEl!.hasAttribute("playsinline")).toBe(true);
    expect(detailsEl).toBeInstanceOf(HTMLDetailsElement);
    expect(detailsEl!.hasAttribute("open")).toBe(true);

    inputEl!.dispatchEvent(new Event("compositionstart"));
    inputEl!.dispatchEvent(new Event("compositionupdate"));
    inputEl!.dispatchEvent(new Event("compositionend"));
    expect(events).toEqual(["start", "update", "end"]);

    // Compile-time guard: React-only synthetic events and camelCase SVG presentation
    // props must NOT be accepted, since underreact maps them literally to DOM APIs.
    const _typeGuards = () => {
      // @ts-expect-error React-only event name; native DOM uses onDblClick
      const _badDblClick: import("underreact/jsx-runtime").HTMLButtonAttributes = { onDoubleClick: () => {} };
      // @ts-expect-error React-only capture syntax is not supported by addEventListener
      const _badCapture: import("underreact/jsx-runtime").HTMLButtonAttributes = { onClickCapture: () => {} };
      // @ts-expect-error SVG presentation attrs are case-sensitive kebab-case
      const _badSvgProp: import("underreact/jsx-runtime").SVGAttributes<SVGPathElement> = { strokeWidth: 2 };
      return [_badDblClick, _badCapture, _badSvgProp];
    };
    expect(typeof _typeGuards).toBe("function");

    // Compile-time completeness assertions against TypeScript's lib.dom.d.ts:
    // fails `tsc --noEmit` if any standard HTML/SVG tag or DOM event is missing,
    // or if any non-existent React-only event slips into DOMEventHandlers.
    type RemoveIndex<T> = {
      [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K];
    };
    type AssertNever<T extends never> = T;
    type ExplicitIntrinsicKeys = keyof RemoveIndex<
      import("underreact/jsx-runtime").JSX.IntrinsicElements
    >;
    type AllDomEventNames = keyof (GlobalEventHandlersEventMap &
      ElementEventMap &
      HTMLMediaElementEventMap);
    type JsxEventNames = {
      [K in keyof import("underreact/jsx-runtime").DOMEventHandlers]-?: K extends `on${infer E}`
        ? Lowercase<E>
        : never;
    }[keyof import("underreact/jsx-runtime").DOMEventHandlers];

    type _CheckMissingHtmlTags = AssertNever<
      Exclude<keyof HTMLElementTagNameMap, ExplicitIntrinsicKeys>
    >;
    type _CheckMissingSvgTags = AssertNever<
      Exclude<keyof SVGElementTagNameMap, ExplicitIntrinsicKeys>
    >;
    type _CheckInvalidJsxEvents = AssertNever<Exclude<JsxEventNames, AllDomEventNames>>;
    type _CheckMissingDomEvents = AssertNever<
      Exclude<Exclude<AllDomEventNames, `webkit${string}`>, JsxEventNames>
    >;
    const _completenessChecked: [
      _CheckMissingHtmlTags?,
      _CheckMissingSvgTags?,
      _CheckInvalidJsxEvents?,
      _CheckMissingDomEvents?,
    ] = [];
    expect(_completenessChecked).toEqual([]);

    unmount();
    container.remove();
  });
});
