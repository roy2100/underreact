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

  it("supports history mode, replaceState, and preserves mounted route on query-only updates", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    window.history.replaceState(null, "", "/metrics?type=steps");

    const r = createRouter({ mode: "history" });
    let mounts = 0;

    function Metrics(_props: { params: Record<string, string> }, _ctx: Context) {
      mounts += 1;
      return <div class="metrics">{r.search}</div>;
    }

    function Other(_props: { params: Record<string, string> }, _ctx: Context) {
      return <div class="other">Other</div>;
    }

    const unmount = mount(
      container,
      <r.Router
        routes={[
          { path: "/metrics", component: Metrics },
          { path: "/other", component: Other },
        ]}
      />,
    );

    expect(r.pathname.get()).toBe("/metrics");
    expect(r.search.get()).toBe("?type=steps");
    expect(r.currentRoute.get()).toBe("/metrics?type=steps");
    expect(mounts).toBe(1);
    expect(container.querySelector(".metrics")!.textContent).toBe("?type=steps");

    // Query-only update must NOT remount Metrics
    r.navigate("/metrics?type=sleep", { replace: true });
    expect(window.location.pathname).toBe("/metrics");
    expect(window.location.search).toBe("?type=sleep");
    expect(r.search.get()).toBe("?type=sleep");
    expect(mounts).toBe(1);
    expect(container.querySelector(".metrics")!.textContent).toBe("?type=sleep");

    // Pathname change mounts Other
    r.navigate("/other");
    expect(window.location.pathname).toBe("/other");
    expect(r.pathname.get()).toBe("/other");
    expect(r.search.get()).toBe("");
    expect(container.querySelector(".other")!.textContent).toBe("Other");

    // History fragment preservation & popstate sync
    r.navigate("/metrics?type=weight#chart");
    expect(r.currentRoute.get()).toBe("/metrics?type=weight#chart");
    expect(r.pathname.get()).toBe("/metrics");
    expect(r.search.get()).toBe("?type=weight");
    expect(mounts).toBe(2);

    // Leading double slashes must collapse so pushState never throws SecurityError
    r.navigate("//metrics?type=hr");
    expect(window.location.pathname).toBe("/metrics");
    expect(r.pathname.get()).toBe("/metrics");
    expect(r.search.get()).toBe("?type=hr");

    window.history.replaceState(null, "", "/other?from=back");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(r.pathname.get()).toBe("/other");
    expect(r.search.get()).toBe("?from=back");
    expect(container.querySelector(".other")!.textContent).toBe("Other");

    unmount();
    container.remove();
    window.history.replaceState(null, "", "/");
  });

  it("supports replace option in hash mode without remounting on query-only updates", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    window.history.replaceState(null, "", "/#/items?tab=a");

    const r = createRouter({ mode: "hash" });
    let mounts = 0;

    function Items(_props: { params: Record<string, string> }, _ctx: Context) {
      mounts += 1;
      return <div class="items">{r.search}</div>;
    }

    const unmount = mount(
      container,
      <r.Router routes={[{ path: "/items", component: Items }]} />,
    );

    expect(r.pathname.get()).toBe("/items");
    expect(r.search.get()).toBe("?tab=a");
    expect(mounts).toBe(1);

    r.navigate("/items?tab=b", { replace: true });
    expect(window.location.hash).toBe("#/items?tab=b");
    expect(r.search.get()).toBe("?tab=b");
    expect(mounts).toBe(1);

    unmount();
    container.remove();
    window.history.replaceState(null, "", "/");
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
    expect(diagnostics[0].rule).toBe("bare-signal-read-in-jsx");
    expect(diagnostics[0].snippet).toBe("{count.get()}");
    expect(diagnostics[1].rule).toBe("bare-signal-read-in-jsx");
    expect(diagnostics[1].snippet).toBe("{query.get()}");
  });

  it("tracks local snapshot variables and allows reads inside reactive or returned thunks", () => {
    const sample = `
      function Bad() {
        const val = count.get();
        const label = read(title);
        return (
          <div>
            <span>{val}</span>
            <p>{label.toUpperCase()}</p>
          </div>
        );
      }
      function Good() {
        const mapVal = myMap.get("key");
        return (
          <div>
            <span>{mapVal}</span>
            <span>{() => { const v = count.get(); return v; }}</span>
            {show ? (() => { const c = count.get(); return <span>{c}</span>; }) : null}
            {show && (() => { const c = count.get(); return <span>{c}</span>; })}
            <For each={rows} key={(x) => x.id}>
              {(item) => () => {
                const name = item.get().name;
                return <span>{name}</span>;
              }}
            </For>
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "Snapshot.tsx");
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics.every((d) => d.rule === "bare-signal-read-in-jsx")).toBe(true);
    expect(diagnostics[0].snippet).toBe("{val}");
    expect(diagnostics[1].snippet).toBe("{label.toUpperCase()}");
  });

  it("flags signal()/computed() inside reactive JSX thunks and allows them in setup or event handlers", () => {
    const sample = `
      function Comp() {
        const ok = signal(0);
        const okDouble = computed(() => ok.get() * 2);
        return (
          <div>
            {() => {
              const bad = signal(1);
              const badDerived = computed(() => bad.get() + 1);
              return <span>{badDerived}</span>;
            }}
            <button onClick={() => { const temp = signal(0); console.log(temp.peek()); }}>
              Click
            </button>
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "ThunkState.tsx");
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics.every((d) => d.rule === "state-in-reactive-thunk")).toBe(true);
  });

  it("flags 1-arg .set()/.update() inside computed() without flagging Map.set(k, v)", () => {
    const sample = `
      const bad1 = computed(() => {
        other.set(1);
        return count.get();
      });
      const bad2 = computed(() => {
        other.update((n) => n + 1);
        return count.get();
      });
      const good = computed(() => {
        const m = new Map<string, number>();
        m.set("a", count.get());
        return m;
      });
    `;

    const diagnostics = checkSource(sample, "ComputedWrite.ts");
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics.every((d) => d.rule === "write-in-computed")).toBe(true);
  });

  it("supports inline and previous-line underreact-ignore suppressions", () => {
    const sample = `
      function Suppressed() {
        const bad = computed(() => {
          // underreact-ignore write-in-computed
          other.set(1);
          return count.get();
        });
        return (
          <div>
            {/* underreact-ignore bare-signal-read-in-jsx */}
            <span>{count.get()}</span>
            <span>{count.get()}</span> {/* underreact-ignore */}
            <span>{count.get()}</span>
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "Suppress.tsx");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].rule).toBe("bare-signal-read-in-jsx");
  });

  it("flags unitless numeric style props while allowing 0, unitless CSS props, and CSS vars", () => {
    const sample = `
      function Styled({ mobile }: { mobile: boolean }) {
        return (
          <div
            style={{
              marginBottom: 4,
              width: mobile ? 320 : "100%",
              margin: 0,
              flex: 1,
              opacity: 0.5,
              zIndex: 10,
              lineHeight: 1.5,
              "--cols": 3,
              padding: "8px",
            }}
          >
            <span style={() => ({ gap: 8, fontWeight: 600 })} />
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "Style.tsx");
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics.every((d) => d.rule === "numeric-style-unit")).toBe(true);
    expect(diagnostics.map((d) => d.snippet)).toEqual([
      "marginBottom: 4",
      "width: 320",
      "gap: 8",
    ]);
  });

  it("flags onChange on text inputs and textareas without flagging checkbox/select/custom components", () => {
    const sample = `
      function Form() {
        return (
          <div>
            <input onChange={() => {}} />
            <input type="search" onChange={() => {}} />
            <textarea onChange={() => {}} />
            <input type="checkbox" onChange={() => {}} />
            <input type="radio" onChange={() => {}} />
            <select onChange={() => {}} />
            <CustomInput onChange={() => {}} />
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "Form.tsx");
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics.every((d) => d.rule === "text-input-onchange")).toBe(true);
  });

  it("flags camelCase SVG attributes on intrinsic SVG tags without flagging Icon components", () => {
    const sample = `
      function Graphic() {
        return (
          <div>
            <Icon strokeWidth={2} />
            <svg viewBox="0 0 24 24">
              <path d="M0 0" strokeWidth={2} strokeLinecap="round" stroke-linejoin="round" />
            </svg>
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "Svg.tsx");
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics.every((d) => d.rule === "svg-camelcase-attr")).toBe(true);
    expect(diagnostics.map((d) => d.snippet)).toEqual([
      "strokeWidth={2}",
      'strokeLinecap="round"',
    ]);
  });

  it("flags React leftover props (dangerouslySetInnerHTML, defaultValue, defaultChecked) on intrinsic tags", () => {
    const sample = `
      function Legacy() {
        return (
          <div>
            <div dangerouslySetInnerHTML={{ __html: "<p>hi</p>" }} />
            <input defaultValue="abc" />
            <input type="checkbox" defaultChecked />
            <label htmlFor="x">ok</label>
            <MyField defaultValue="ok-on-component" />
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "Legacy.tsx");
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics.every((d) => d.rule === "react-leftover-prop")).toBe(true);
  });

  it("flags <For> wrapped in a reactive thunk that also reads the same array signal", () => {
    const sample = `
      function Bad({ items }: { items: Signal<Item[]> }) {
        return (
          <div>
            {() => {
              const list = items.get();
              if (list.length === 0) return <Empty />;
              return <For each={items} key={(x) => x.id}>{(it) => <Row item={it} />}</For>;
            }}
            {() => (items.get().length > 0 ? <For each={items} key={(x) => x.id}>{(it) => <Row item={it} />}</For> : null)}
            {() => {
              const list = items.get();
              return <For each={list} key={(x) => x.id}>{(it) => <Row item={it} />}</For>;
            }}
          </div>
        );
      }
      function Good({ items, show }: { items: Signal<Item[]>; show: Signal<boolean> }) {
        const hasItems = computed(() => items.get().length > 0);
        return (
          <div>
            {() => (hasItems.get() ? <For each={items} key={(x) => x.id}>{(it) => <Row item={it} />}</For> : <Empty />)}
            {() => (show.get() ? <For each={items} key={(x) => x.id}>{(it) => <Row item={it} />}</For> : null)}
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "ForGuard.tsx");
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics.every((d) => d.rule === "for-in-signal-thunk")).toBe(true);
  });

  it("for-in-signal-thunk catches read(sig), nested zero-arg JSX child thunks, and respects shadowing", () => {
    const sample = `
      function Bad({ collections, archivedFeeds, archivedOpen }: any) {
        const renderHelper = () => {
          if (collections.get().length === 0) return null;
          return <For each={collections} key={(x: any) => x.id}>{(it: any) => <span>{it}</span>}</For>;
        };
        return (
          <div>
            {() => {
              const list = read(collections);
              if (list.length === 0) return <Empty />;
              return <For each={() => read(collections)} key={(x: any) => x.id}>{(it: any) => <span>{it}</span>}</For>;
            }}
            {() =>
              archivedFeeds.get().length > 0 ? (
                <section>
                  {() =>
                    archivedOpen.get() ? (
                      <For each={archivedFeeds} key={(x: any) => x.id}>{(it: any) => <span>{it}</span>}</For>
                    ) : null
                  }
                </section>
              ) : null
            }
            {renderHelper}
          </div>
        );
      }
      function Good({ collections, other }: any) {
        const read = (x: any) => x;
        return (
          <div>
            {() => {
              const list = read(collections);
              return <For each={() => read(collections)} key={(x: any) => x.id}>{(it: any) => <span>{it}</span>}</For>;
            }}
            {() => {
              const count = collections.get().length;
              return (
                <div>
                  {() => {
                    const collections = other;
                    return <For each={collections} key={(x: any) => x.id}>{(it: any) => <span>{it}</span>}</For>;
                  }}
                </div>
              );
            }}
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "ForNestedAndRead.tsx");
    expect(diagnostics.filter((d) => d.rule === "for-in-signal-thunk")).toHaveLength(3);
    // Ensure <For each={() => read(collections)}> is not double-reported as redundant-branch-signal-read
    expect(diagnostics.filter((d) => d.rule === "redundant-branch-signal-read")).toHaveLength(0);
  });

  it("redundant-branch-signal-read flags inline, helper, and nested thunks without false positives", () => {
    const sample = `
      function Bad({ currentEpisode, searchTab, status }: any) {
        const renderPlayer = () => {
          const ep = currentEpisode.get();
          if (!ep) return null;
          return (
            <PodcastPlayer
              episode={() => currentEpisode.get() ?? ep}
              onRetry={() => retry(currentEpisode.get())}
              ref={(el: any) => { void currentEpisode.get(); }}
              render={(x: any) => currentEpisode.get()?.title ?? x}
            />
          );
        };
        function renderTab() {
          const tab = read(searchTab);
          if (!tab) return null;
          return <SearchTab tab={() => read(searchTab) ?? tab} />;
        }
        return (
          <div>
            {renderPlayer}
            {renderPlayer}
            {renderTab}
            {() =>
              status.get().enabled ? (
                <div>
                  {() => (status.get().ready ? <span>{() => status.get().label}</span> : null)}
                </div>
              ) : null
            }
            {() => {
              const ep = currentEpisode.get();
              if (!ep) return null;
              return (
                // underreact-ignore redundant-branch-signal-read
                <span title={() => currentEpisode.get()?.title} />
              );
            }}
          </div>
        );
      }
      function Good({ currentEpisode, other }: any) {
        const hasEpisode = computed(() => Boolean(currentEpisode.get()));
        return (
          <div>
            {() => (hasEpisode.get() ? <PodcastPlayer episode={() => currentEpisode.get()} /> : null)}
            {() => {
              const ep = currentEpisode.get();
              if (!ep) return null;
              return (
                <div>
                  <span title={() => other.get()} />
                  <span title={() => currentEpisode.peek()?.title} />
                  {() => {
                    const currentEpisode = other;
                    return <span>{currentEpisode.get()}</span>;
                  }}
                </div>
              );
            }}
          </div>
        );
      }
    `;

    const diagnostics = checkSource(sample, "RedundantBranch.tsx");
    const redundant = diagnostics.filter((d) => d.rule === "redundant-branch-signal-read");
    // 1 (renderPlayer, deduped across 2 uses) + 1 (renderTab) + 2 (status.ready + status.label, deduped) = 4
    expect(redundant).toHaveLength(4);
  });

  it("watch-new-container flags derived container watchers without equals and allows bare/equals/opaque opts", () => {
    const sample = `
      function Test(ctx: Context, panelCtx: Context, opts: any) {
        // Flagged: derived elements without equals
        ctx.watch(() => [getMs(), read(title)] as const, () => {});
        panelCtx.watch(() => ({ id: item.get().id, open: flag.get() }), () => {}, { immediate: true });
        ctx.watch(() => [cond.get() ? 1 : 0, a.get()], () => {});

        // Suppressed
        // underreact-ignore watch-new-container
        ctx.watch(() => [getMs(), read(title)] as const, () => {});

        // Allowed: bare primitive signal reads only
        ctx.watch(() => [a.get(), b.get()] as const, () => {});
        ctx.watch(() => ({ a: a.get(), b: props.b.get(), c: 1 }), () => {});

        // Allowed: explicit equals or opaque/spread options
        ctx.watch(() => [getMs(), read(title)] as const, () => {}, { equals: shallowEqual });
        ctx.watch(() => [getMs(), read(title)] as const, () => {}, opts);
        ctx.watch(() => [getMs(), read(title)] as const, () => {}, { ...opts });

        // Allowed: non-ctx receiver
        store.watch(() => [getMs(), read(title)] as const, () => {});
      }
    `;

    const diagnostics = checkSource(sample, "WatchContainer.ts");
    const hits = diagnostics.filter((d) => d.rule === "watch-new-container");
    expect(hits).toHaveLength(3);
  });
});
