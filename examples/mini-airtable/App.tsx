import { batch, For, computed, mount, signal } from "underreact";
import { commit, mounts, redoCount, replay, rows, statuses, sum, undoCount } from "./store";
import { TableView } from "./TableView";

function BoardView() {
  return (
    <div class="board">
      {statuses.map((status, index) => {
        const cards = computed(() => rows.filter(row => row.status.get() === status));
        return (
          <section data-status={status}>
            <h2>{status} <small>{() => cards.get().length}</small></h2>
            <For each={cards} key={row => row.id}>
              {item => {
                const row = item.peek();
                return (
                  <article>
                    <strong>{row.title}</strong>
                    <div>
                      <span>{() => row.total.get().toFixed(2)}</span>
                      {[-1, 1].map(step => {
                        const target = statuses[index + step];
                        return target && (
                          <button aria-label={() => `${row.title.get()} → ${target}`}
                            onClick={() => commit(row.status, target)}>
                            {step < 0 ? "←" : "→"}
                          </button>
                        );
                      })}
                    </div>
                  </article>
                );
              }}
            </For>
          </section>
        );
      })}
    </div>
  );
}

function App() {
  const board = signal(false);
  return (
    <main>
      <header>
        <h1>Mini Airtable</h1>
        <nav>
          <button aria-pressed={() => !board.get()} onClick={() => board.set(false)}>表格视图 (Table)</button>
          <button aria-pressed={board} onClick={() => board.set(true)}>看板视图 (Board)</button>
        </nav>
        <div>
          <button disabled={() => !undoCount.get()} onClick={() => replay("undo")}>Undo ({undoCount})</button>
          <button disabled={() => !redoCount.get()} onClick={() => replay("redo")}>Redo ({redoCount})</button>
        </div>
      </header>
      {() => board.get() ? <BoardView /> : <TableView />}
      <footer>
        <span>{rows.length} rows · Row mounts {mounts}</span>
        <strong>SUM　{() => sum.get().toFixed(2)}</strong>
      </footer>
    </main>
  );
}

if (import.meta.env.MODE === "benchmark") performance.mark("mount-start");
mount(document.getElementById("app")!, App);
if (import.meta.env.MODE === "benchmark") {
  performance.measure("mount", "mount-start");
  Object.assign(window, {
    bumpPrices: () => batch(() => {
      for (const row of rows) row.price.update(value => value + 1);
    }),
  });
}
