import { afterEach, describe, expect, it } from "vitest";
import { createRootContext, type Context } from "underreact";
import {
  createContextKey,
  fromExternal,
  inject,
  injectOptional,
  provide,
} from "underreact/x/context";
import { cleanup, render, renderHook } from "underreact/x/testing";

afterEach(cleanup);

describe("x/context", () => {
  it("provides and injects values across nested component trees", () => {
    const AudioKey = createContextKey<{ name: string }>("AudioEngine");

    function Leaf(_props: {}, ctx: Context) {
      const audio = inject(ctx, AudioKey);
      return <span class="audio">{audio.name}</span>;
    }

    function Middle(_props: {}, _ctx: Context) {
      return (
        <div>
          <Leaf />
        </div>
      );
    }

    function App(_props: {}, ctx: Context) {
      provide(ctx, AudioKey, { name: "html-audio" });
      return <Middle />;
    }

    const { container } = render(App);
    expect(container.querySelector(".audio")!.textContent).toBe("html-audio");
  });

  it("shadows ancestor values in child contexts, including explicit undefined", () => {
    const ThemeKey = createContextKey<string | undefined>("Theme", "light");
    const root = createRootContext();
    const mid = root.derive();
    const leaf = mid.derive();

    expect(inject(leaf, ThemeKey)).toBe("light");

    provide(root, ThemeKey, "dark");
    expect(inject(leaf, ThemeKey)).toBe("dark");

    provide(mid, ThemeKey, undefined);
    expect(inject(leaf, ThemeKey)).toBeUndefined();
    expect(inject(root, ThemeKey)).toBe("dark");

    root.dispose();
  });

  it("throws on missing required key and returns default or undefined for injectOptional", () => {
    const RequiredKey = createContextKey<number>("Required");
    const DefaultKey = createContextKey<string>("Default", "fallback");
    const root = createRootContext();
    const child = root.derive();

    expect(injectOptional(root, RequiredKey)).toBeUndefined();
    expect(injectOptional(child, DefaultKey)).toBe("fallback");
    provide(root, DefaultKey, "provided");
    expect(injectOptional(child, DefaultKey)).toBe("provided");
    expect(() => inject(root, RequiredKey)).toThrow(/ContextKey\("Required"\)/);

    root.dispose();
  });

  it("bridges external stores via fromExternal and cleans up on dispose", () => {
    let value = 1;
    const listeners = new Set<() => void>();
    const subscribe = (cb: () => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    };
    const emit = (next: number) => {
      value = next;
      for (const l of listeners) l();
    };

    const { result: sig, unmount } = renderHook((ctx) =>
      fromExternal(ctx, subscribe, () => value),
    );

    expect(sig.get()).toBe(1);
    expect(listeners.size).toBe(1);

    emit(42);
    expect(sig.get()).toBe(42);

    unmount();
    expect(listeners.size).toBe(0);

    emit(99);
    expect(sig.get()).toBe(42);
  });

  it("does not subscribe when fromExternal is called on an already-disposed context", () => {
    const root = createRootContext();
    root.dispose();

    let subscribed = false;
    const sig = fromExternal(
      root,
      () => {
        subscribed = true;
        return () => {};
      },
      () => "initial",
    );

    expect(sig.get()).toBe("initial");
    expect(subscribed).toBe(false);
  });
});
