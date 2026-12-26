import { For, type Context } from "underreact";
import { createTaskStore, type Filter } from "./state";

const FILTERS: readonly { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "done", label: "Done" },
];

export function App(_props: Record<string, never>, ctx: Context) {
  const store = createTaskStore([
    { id: 1, title: "Run `bun run dev` with zero node_modules", done: true },
    { id: 2, title: "Bundle production assets with `bun run build`", done: false },
    { id: 3, title: "Verify reactive state with `bun test`", done: false },
  ]);

  let inputEl: HTMLInputElement | null = null;
  ctx.onMount(() => {
    inputEl?.focus();
  });

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    if (store.addTask()) {
      inputEl?.focus();
    }
  };

  return (
    <main class="shell">
      <header class="header">
        <p class="eyebrow">underreact + Bun</p>
        <h1>Zero-Dependency Frontend</h1>
        <p class="subtitle">
          No Vite, no Vitest, no compiler plugins — just standard{" "}
          <code>jsx: "react-jsx"</code> and native Bun.
        </p>
      </header>

      <form class="composer" onSubmit={handleSubmit}>
        <input
          ref={(el) => {
            inputEl = el;
          }}
          type="text"
          class="input"
          placeholder="Add a task and press Enter..."
          value={store.draft}
          onInput={(e) => store.draft.set((e.target as HTMLInputElement).value)}
        />
        <button type="submit" class="btn-primary">
          Add
        </button>
      </form>

      <div class="toolbar">
        <div class="filters" role="tablist" aria-label="Filter tasks">
          {FILTERS.map((f) => (
            <button
              type="button"
              role="tab"
              aria-selected={() => (store.filter.get() === f.id ? "true" : "false")}
              class={() => (store.filter.get() === f.id ? "tab active" : "tab")}
              onClick={() => store.filter.set(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <span class="meta">
          {() => `${store.remainingCount.get()} remaining`}
        </span>
      </div>

      <ul class="list">
        <For each={store.visibleTasks} key={(t) => t.id}>
          {(task) => (
            <li class={() => (task.get().done ? "item done" : "item")}>
              <label class="item-label">
                <input
                  type="checkbox"
                  checked={() => task.get().done}
                  onChange={() => store.toggleTask(task.peek().id)}
                />
                <span>{() => task.get().title}</span>
              </label>
              <button
                type="button"
                class="btn-ghost"
                aria-label="Remove task"
                onClick={() => store.removeTask(task.peek().id)}
              >
                ×
              </button>
            </li>
          )}
        </For>
      </ul>

      {() =>
        store.completedCount.get() > 0 ? (
          <footer class="footer">
            <button
              type="button"
              class="btn-link"
              onClick={() => store.clearCompleted()}
            >
              Clear completed ({store.completedCount})
            </button>
          </footer>
        ) : null
      }
    </main>
  );
}
