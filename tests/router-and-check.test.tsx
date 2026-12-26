import { describe, expect, it } from "vitest";
import {
  Router,
  createRouter,
  currentRoute,
  matchRoute,
  mount,
  navigate,
  type Context,
} from "underreact";
import { checkSource } from "../scripts/check-underreact";

describe("router", () => {
  it("matches static, parameterized, and wildcard routes", () => {
    expect(matchRoute("/", "/")).toEqual({});
    expect(matchRoute("/notes/:id", "/notes/42")).toEqual({ id: "42" });
    expect(matchRoute("/notes/:id", "/notes/42?tab=edit")).toEqual({ id: "42" });
    expect(matchRoute("/notes/:id", "/other/42")).toBeNull();
    expect(matchRoute("*", "/anything/here")).toEqual({});
  });

  it("renders matched routes, passes params, handles 404 fallback, and disposes old route ctx", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const disposed: string[] = [];

    function Home(_props: { params: Record<string, string> }, ctx: Context) {
      ctx.defer(() => disposed.push("home"));
      return <div class="page">Home</div>;
    }

    function NoteDetail(props: { params: Record<string, string> }, ctx: Context) {
      ctx.defer(() => disposed.push(`note:${props.params.id}`));
      return <div class="page">Note {props.params.id}</div>;
    }

    function NotFound(props: { path: string }, _ctx: Context) {
      return <div class="page">404:{props.path}</div>;
    }

    navigate("/", { mode: "memory" });
    const unmount = mount(
      container,
      <Router
        mode="memory"
        routes={[
          { path: "/", component: Home },
          { path: "/notes/:id", component: NoteDetail },
        ]}
        fallback={NotFound}
      />,
    );

    expect(currentRoute.get()).toBe("/");
    expect(container.querySelector(".page")!.textContent).toBe("Home");

    navigate("/notes/abc");
    expect(currentRoute.get()).toBe("/notes/abc");
    expect(disposed).toEqual(["home"]);
    expect(container.querySelector(".page")!.textContent).toBe("Note abc");

    navigate("/unknown/path");
    expect(disposed).toEqual(["home", "note:abc"]);
    expect(container.querySelector(".page")!.textContent).toBe("404:/unknown/path");

    unmount();
    container.remove();
  });

  it("supports isolated router instances via createRouter()", () => {
    const r1 = createRouter({ mode: "memory", initialPath: "/a" });
    const r2 = createRouter({ mode: "memory", initialPath: "/b" });

    expect(r1.currentRoute.get()).toBe("/a");
    expect(r2.currentRoute.get()).toBe("/b");

    r1.navigate("/a/1");
    expect(r1.currentRoute.get()).toBe("/a/1");
    expect(r2.currentRoute.get()).toBe("/b");
  });
});

describe("check-underreact static JSX guardrail", () => {
  it("flags bare .get() in JSX expressions without false positives on signals or thunks", () => {
    const sample = `
      function Bad() {
        return (
          <div>
            <span>{count.get()}</span>
            <input value={query.get()} />
          </div>
        );
      }
      function Good() {
        return (
          <div>
            <span>{count}</span>
            <span>{() => count.get() * 2}</span>
            <span>{cond ? () => count.get() : null}</span>
            <span>{items.map((x) => x.get())}</span>
            <button onClick={() => console.log(count.get())}>Log</button>
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "Sample.tsx");
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0].snippet).toBe("{count.get()}");
    expect(diagnostics[1].snippet).toBe("{query.get()}");
  });
});
