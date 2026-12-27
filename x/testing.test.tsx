import { afterEach, describe, expect, it } from "vitest";
import { signal, type Context } from "underreact";
import { createContextKey, inject, provide } from "underreact/x/context";
import { cleanup, render, renderHook } from "underreact/x/testing";

afterEach(cleanup);

describe("x/testing", () => {
  it("renders components, updates synchronously, and cleans up DOM + defers", () => {
    const disposed: string[] = [];
    const count = signal(0);

    function Counter(_props: {}, ctx: Context) {
      ctx.defer(() => disposed.push("counter"));
      return (
        <button class="btn" onClick={() => count.update((n) => n + 1)}>
          {count}
        </button>
      );
    }

    const { container } = render(Counter);
    const btn = container.querySelector<HTMLButtonElement>(".btn")!;
    expect(btn.textContent).toBe("0");

    btn.click();
    expect(btn.textContent).toBe("1");
    expect(document.body.contains(container)).toBe(true);

    cleanup();
    expect(disposed).toEqual(["counter"]);
    expect(document.body.contains(container)).toBe(false);
  });

  it("supports setup(ctx) for injecting test mocks via x/context", () => {
    const ApiKey = createContextKey<() => string>("Api");

    function Panel(_props: {}, ctx: Context) {
      const api = inject(ctx, ApiKey);
      return <div class="out">{api()}</div>;
    }

    const { container } = render(<Panel />, {
      setup: (ctx) => provide(ctx, ApiKey, () => "mocked"),
    });

    expect(container.querySelector(".out")!.textContent).toBe("mocked");
  });

  it("removes auto-created container when render throws", () => {
    const before = document.body.children.length;

    function Broken(): never {
      throw new Error("boom");
    }

    expect(() => render(Broken)).toThrow("boom");
    expect(document.body.children.length).toBe(before);
  });

  it("preserves user-supplied container on unmount", () => {
    const custom = document.createElement("section");
    document.body.appendChild(custom);

    const { unmount } = render(<div>hi</div>, { container: custom });
    expect(custom.textContent).toBe("hi");

    unmount();
    expect(custom.textContent).toBe("");
    expect(document.body.contains(custom)).toBe(true);
    custom.remove();
  });

  it("runs renderHook with isolated context and disposes on cleanup", () => {
    let cleaned = false;
    const { result } = renderHook((ctx) => {
      const s = signal("a");
      ctx.defer(() => {
        cleaned = true;
      });
      return s;
    });

    expect(result.get()).toBe("a");
    cleanup();
    expect(cleaned).toBe(true);
  });

  it("disposes hook context when renderHook throws", () => {
    let cleaned = false;
    expect(() =>
      renderHook((ctx) => {
        ctx.defer(() => {
          cleaned = true;
        });
        throw new Error("hook-boom");
      }),
    ).toThrow("hook-boom");
    expect(cleaned).toBe(true);
  });
});
