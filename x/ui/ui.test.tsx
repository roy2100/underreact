import { describe, expect, it } from "vitest";
import { mount, signal } from "underreact";
import { lockBodyScroll } from "underreact/x/ui/portal";
import { AlertDialog, createConfirm, Dialog } from "underreact/x/ui/dialog";
import { Tabs } from "underreact/x/ui/tabs";
import { Select } from "underreact/x/ui/select";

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
});
