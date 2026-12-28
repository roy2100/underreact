import { describe, expect, it } from "vitest";
import { mount, signal } from "underreact";
import { lockBodyScroll, Portal } from "underreact/x/ui/portal";
import { AlertDialog, createConfirm, Dialog } from "underreact/x/ui/dialog";
import { Tabs } from "underreact/x/ui/tabs";
import { Select } from "underreact/x/ui/select";
import { Popover } from "underreact/x/ui/popover";

describe("x/ui/portal", () => {
  it("reference-counts body scroll lock across nested overlays", () => {
    document.body.style.overflow = "auto";
    const unlock1 = lockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");

    const unlock2 = lockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");

    // Closing inner overlay must keep scroll locked
    unlock2();
    unlock2(); // idempotent
    expect(document.body.style.overflow).toBe("hidden");

    // Closing outer overlay restores original overflow
    unlock1();
    expect(document.body.style.overflow).toBe("auto");
    document.body.style.overflow = "";
  });

  it("mounts <Portal> into a custom container, supports render-fn children, and cleans up on close", () => {
    const appHost = document.createElement("div");
    const customContainer = document.createElement("div");
    document.body.appendChild(appHost);
    document.body.appendChild(customContainer);

    const open = signal(false);
    let disposed = 0;

    const unmount = mount(
      appHost,
      <Portal
        open={open}
        container={customContainer}
        onEscape={() => open.set(false)}
      >
        {(portalCtx) => {
          portalCtx.defer(() => {
            disposed += 1;
          });
          return <div class="portal-body">Inside Custom</div>;
        }}
      </Portal>,
    );

    expect(customContainer.querySelector(".portal-body")).toBeNull();

    open.set(true);
    expect(customContainer.querySelector(".portal-body")?.textContent).toBe("Inside Custom");

    // Escape closes via onEscape and disposes portalCtx
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(open.get()).toBe(false);
    expect(customContainer.querySelector(".portal-body")).toBeNull();
    expect(disposed).toBe(1);

    unmount();
    appHost.remove();
    customContainer.remove();
  });
});

describe("x/ui/dialog", () => {
  it("closes nested dialogs LIFO on Escape and restores trigger focus", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const outerOpen = signal(false);
    const innerOpen = signal(false);

    const unmount = mount(
      container,
      <div>
        <button class="trigger" onClick={() => outerOpen.set(true)}>
          Open
        </button>
        <Dialog
          open={outerOpen}
          onClose={() => outerOpen.set(false)}
          contentClass="outer-dialog"
        >
          <div>Outer</div>
        </Dialog>
        <AlertDialog
          open={innerOpen}
          onClose={() => innerOpen.set(false)}
          contentClass="inner-alert"
        >
          <div>Inner</div>
        </AlertDialog>
      </div>,
    );

    const trigger = container.querySelector<HTMLButtonElement>(".trigger")!;
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    outerOpen.set(true);
    expect(document.querySelector(".outer-dialog")).not.toBeNull();
    expect(document.body.style.overflow).toBe("hidden");

    innerOpen.set(true);
    expect(document.querySelector(".inner-alert")).not.toBeNull();

    // AlertDialog does not close on overlay click by default
    const overlays = document.querySelectorAll<HTMLElement>("[data-dialog-overlay]");
    overlays[overlays.length - 1].click();
    expect(innerOpen.get()).toBe(true);

    // First Escape closes ONLY the topmost (inner) dialog
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(innerOpen.get()).toBe(false);
    expect(outerOpen.get()).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");

    // Second Escape closes the outer dialog, unlocks scroll, restores focus
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(outerOpen.get()).toBe(false);
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(trigger);

    unmount();
    container.remove();
  });

  it("createConfirm settles previous pending prompt with false if superseded", async () => {
    const ctrl = createConfirm<{ title: string }>();

    const p1 = ctrl.confirm({ title: "First" });
    expect(ctrl.current.get()?.title).toBe("First");

    const p2 = ctrl.confirm({ title: "Second" });
    expect(await p1).toBe(false);
    expect(ctrl.current.get()?.title).toBe("Second");

    ctrl.resolve(true);
    expect(await p2).toBe(true);
    expect(ctrl.current.get()).toBeNull();
  });
});

describe("x/ui/tabs", () => {
  it("supports arrow/Home/End navigation, skips disabled tabs, and moves focus", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const active = signal<"a" | "b" | "c">("a");

    const unmount = mount(
      container,
      <Tabs
        value={active}
        onValueChange={(v) => active.set(v)}
        options={[
          { value: "a", label: "A" },
          { value: "b", label: "B", disabled: true },
          { value: "c", label: "C" },
        ]}
      />,
    );

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]')!;
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs[0].getAttribute("data-state")).toBe("active");
    expect(tabs[0].tabIndex).toBe(0);
    expect(tabs[2].tabIndex).toBe(-1);

    tabs[0].focus();
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));

    // Skipped disabled tab "b" -> landed on "c" and moved DOM focus
    expect(active.get()).toBe("c");
    expect(tabs[2].getAttribute("data-state")).toBe("active");
    expect(document.activeElement).toBe(tabs[2]);

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(active.get()).toBe("a");
    expect(document.activeElement).toBe(tabs[0]);

    unmount();
    container.remove();
  });

  it("supports vertical orientation, non-looping edges, End key, and click selection", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const active = signal<"one" | "two" | "three">("one");

    const unmount = mount(
      container,
      <Tabs
        value={active}
        onValueChange={(v) => active.set(v)}
        orientation="vertical"
        loop={false}
        options={[
          { value: "one", label: "One" },
          { value: "two", label: "Two", disabled: true },
          { value: "three", label: "Three" },
        ]}
      />,
    );

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]')!;
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tablist.getAttribute("aria-orientation")).toBe("vertical");

    // ArrowUp at first item does not wrap when loop=false
    tabs[0].focus();
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(active.get()).toBe("one");

    // End jumps to last enabled tab
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(active.get()).toBe("three");
    expect(document.activeElement).toBe(tabs[2]);

    // ArrowDown at last item does not wrap when loop=false
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(active.get()).toBe("three");

    // ArrowUp skips disabled "two" back to "one"
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(active.get()).toBe("one");

    // Unhandled key is ignored
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "KeyA", bubbles: true }));
    expect(active.get()).toBe("one");

    // Clicking disabled tab does nothing; clicking enabled tab updates value
    tabs[1].click();
    expect(active.get()).toBe("one");
    tabs[2].click();
    expect(active.get()).toBe("three");

    unmount();
    container.remove();
  });
});

describe("x/ui/select", () => {
  it("navigates options with keyboard, skips disabled items, and closes on Escape", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const val = signal<string>("");

    const unmount = mount(
      container,
      <Select
        value={val}
        onValueChange={(v) => val.set(v)}
        placeholder="Pick one"
        options={[
          { value: "sleep", label: "Sleep" },
          { value: "steps", label: "Steps", disabled: true },
          { value: "weight", label: "Weight" },
        ]}
      />,
    );

    const trigger = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(trigger.textContent).toBe("Pick one");
    expect(trigger.getAttribute("data-placeholder")).toBe("");

    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const options = document.querySelectorAll<HTMLElement>('[role="option"]');
    expect(options.length).toBe(3);
    expect(options[0].getAttribute("data-highlighted")).toBe("");

    // ArrowDown skips disabled "steps" and highlights "weight"
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(options[2].getAttribute("data-highlighted")).toBe("");

    // Enter selects "weight" and closes menu
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(val.get()).toBe("weight");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent).toBe("Weight");
    expect(document.activeElement).toBe(trigger);

    unmount();
    container.remove();
  });

  it("handles click toggle, outside click, mouse selection, Home/End/ArrowUp, slots, disabled, and offscreen scroll", () => {
    const container = document.createElement("div");
    const outside = document.createElement("div");
    document.body.appendChild(container);
    document.body.appendChild(outside);
    const val = signal<string>("a");
    const disabled = signal(false);

    const unmount = mount(
      container,
      <Select
        value={val}
        onValueChange={(v) => val.set(v)}
        disabled={disabled}
        renderIcon={() => <span class="sel-icon">v</span>}
        renderIndicator={() => <span class="sel-check">*</span>}
        options={[
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta", disabled: true },
          { value: "c", label: "Gamma" },
        ]}
      />,
    );

    const trigger = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(trigger.querySelector(".sel-icon")?.textContent).toBe("v");

    // Click opens menu and renders indicator on checked option
    trigger.click();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    let options = document.querySelectorAll<HTMLElement>('[role="option"]');
    expect(options[0].querySelector(".sel-check")?.textContent).toBe("*");

    // End / Home / ArrowUp navigation
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(options[2].getAttribute("data-highlighted")).toBe("");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(options[0].getAttribute("data-highlighted")).toBe("");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(options[2].getAttribute("data-highlighted")).toBe("");

    // Mouse enter highlights enabled item; mousedown on disabled item does nothing
    options[0].dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    expect(options[0].getAttribute("data-highlighted")).toBe("");
    options[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(val.get()).toBe("a");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    // Outside mousedown closes menu
    outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Reopen and select via mousedown
    trigger.click();
    options = document.querySelectorAll<HTMLElement>('[role="option"]');
    options[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(val.get()).toBe("c");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Reopen, simulate trigger scrolling out of viewport -> closes menu
    trigger.click();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    trigger.getBoundingClientRect = () =>
      ({ top: -100, bottom: -60, left: 0, right: 100, width: 100, height: 40, x: 0, y: -100, toJSON: () => ({}) }) as DOMRect;
    window.dispatchEvent(new Event("scroll"));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Disabled trigger ignores click
    disabled.set(true);
    trigger.click();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    unmount();
    container.remove();
    outside.remove();
  });
});

describe("x/ui/popover", () => {
  it("supports uncontrolled toggle, outside click, and Escape dismissal", () => {
    const container = document.createElement("div");
    const outside = document.createElement("div");
    document.body.appendChild(container);
    document.body.appendChild(outside);

    const unmount = mount(
      container,
      <Popover
        trigger="Menu"
        triggerClass="pop-trigger"
        contentClass="pop-content"
        side="bottom"
        align="end"
      >
        {({ close }) => (
          <button type="button" class="pop-item" onClick={close}>
            Action
          </button>
        )}
      </Popover>,
    );

    const trigger = container.querySelector<HTMLButtonElement>(".pop-trigger")!;
    expect(trigger.getAttribute("data-state")).toBe("closed");
    expect(document.querySelector(".pop-content")).toBeNull();

    trigger.click();
    expect(trigger.getAttribute("data-state")).toBe("open");
    const content = document.querySelector<HTMLElement>(".pop-content")!;
    expect(content).not.toBeNull();
    expect(content.getAttribute("data-state")).toBe("open");

    // Outside click closes popover
    outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(document.querySelector(".pop-content")).toBeNull();
    expect(trigger.getAttribute("data-state")).toBe("closed");

    // Reopen and close via Escape
    trigger.click();
    expect(document.querySelector(".pop-content")).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".pop-content")).toBeNull();

    // Reopen and close via render api.close()
    trigger.click();
    document.querySelector<HTMLButtonElement>(".pop-item")!.click();
    expect(document.querySelector(".pop-content")).toBeNull();

    unmount();
    container.remove();
    outside.remove();
  });

  it("supports controlled mode with custom renderTrigger and restoreFocus=false", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const open = signal(false);

    const unmount = mount(
      container,
      <Popover
        open={open}
        onOpenChange={(v) => open.set(v)}
        restoreFocus={false}
        side="top"
        align="start"
        renderTrigger={({ anchorRef, toggle }) => (
          <div ref={anchorRef} class="custom-anchor">
            <button type="button" class="custom-btn" onClick={toggle}>
              Toggle
            </button>
          </div>
        )}
      >
        <div class="controlled-body">Items</div>
      </Popover>,
    );

    expect(document.querySelector(".controlled-body")).toBeNull();
    container.querySelector<HTMLButtonElement>(".custom-btn")!.click();
    expect(open.get()).toBe(true);
    expect(document.querySelector(".controlled-body")?.textContent).toBe("Items");

    open.set(false);
    expect(document.querySelector(".controlled-body")).toBeNull();

    unmount();
    container.remove();
  });
});
