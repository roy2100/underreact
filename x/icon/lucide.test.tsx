import { describe, expect, it } from "vitest";
import { mount, signal } from "underreact";
import { Icon, type IconNode } from "underreact/x/icon";

const SearchIcon: IconNode = [
  ["circle", { cx: "11", cy: "11", r: "8" }],
  ["path", { d: "m21 21-4.3-4.3" }],
];

const CheckIcon: IconNode = [["path", { d: "M20 6 9 17l-5-5" }]];

describe("x/icon (lucide)", () => {
  it("renders static lucide IconNode with SVG namespace and defaults", () => {
    const container = document.createElement("div");
    const unmount = mount(container, <Icon icon={SearchIcon} className="ic" />);

    const svg = container.querySelector("svg")!;
    expect(svg).not.toBeNull();
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("width")).toBe("24");
    expect(svg.getAttribute("height")).toBe("24");
    expect(svg.getAttribute("stroke")).toBe("currentColor");
    expect(svg.getAttribute("stroke-width")).toBe("2");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("class")).toBe("ic");

    const circle = svg.querySelector("circle")!;
    const path = svg.querySelector("path")!;
    expect(circle.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(circle.getAttribute("r")).toBe("8");
    expect(path.getAttribute("d")).toBe("m21 21-4.3-4.3");

    unmount();
  });

  it("supports reactive icon, size, color, and strokeWidth props", () => {
    const container = document.createElement("div");
    const active = signal(false);
    const size = signal<number | undefined>(16);
    const color = signal<string | undefined>("#ff0000");

    const unmount = mount(
      container,
      <Icon
        icon={() => (active.get() ? CheckIcon : SearchIcon)}
        size={size}
        color={color}
        strokeWidth={() => (active.get() ? 2.5 : 1.5)}
      />,
    );

    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("width")).toBe("16");
    expect(svg.getAttribute("stroke")).toBe("#ff0000");
    expect(svg.getAttribute("stroke-width")).toBe("1.5");
    expect(svg.querySelectorAll("circle").length).toBe(1);

    active.set(true);
    size.set(undefined);
    color.set(undefined);

    expect(svg.getAttribute("width")).toBe("24");
    expect(svg.getAttribute("stroke")).toBe("currentColor");
    expect(svg.getAttribute("stroke-width")).toBe("2.5");
    expect(svg.querySelectorAll("circle").length).toBe(0);
    expect(svg.querySelector("path")!.getAttribute("d")).toBe("M20 6 9 17l-5-5");

    unmount();
  });

  it("omits aria-hidden when aria-label is provided", () => {
    const container = document.createElement("div");
    const unmount = mount(container, <Icon icon={CheckIcon} aria-label="Done" />);

    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-label")).toBe("Done");
    expect(svg.getAttribute("aria-hidden")).toBeNull();

    unmount();
  });
});
