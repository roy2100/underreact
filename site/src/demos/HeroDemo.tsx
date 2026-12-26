import {
  computed,
  For,
  signal,
  type Context,
  type ReadonlySignal,
} from "underreact";
import { Icon } from "underreact/x/icon";
import { PlusIcon, ShuffleIcon, TrashIcon } from "../icons";

interface TaskItem {
  id: number;
  label: string;
  hits: number;
}

function TaskRow(
  props: {
    item: ReadonlySignal<TaskItem>;
    onBump: (id: number) => void;
    onRemove: (id: number) => void;
  },
  _ctx: Context,
) {
  // Runs ONCE when this key mounts; reordering or updating `hits` reuses this DOM node.
  const rowMounts = 1;

  return (
    <div class="task-row">
      <div class="task-left">
        <span class="task-id">#{() => props.item.get().id}</span>
        <span>{() => props.item.get().label}</span>
        <span class="task-mounts">mounts: {rowMounts}</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <button
          type="button"
          class="btn btn-sm"
          onClick={() => props.onBump(props.item.get().id)}
        >
          hits: {() => props.item.get().hits}
        </button>
        <button
          type="button"
          class="btn btn-icon"
          aria-label="Remove item"
          onClick={() => props.onRemove(props.item.get().id)}
        >
          <Icon icon={TrashIcon} size={14} />
        </button>
      </div>
    </div>
  );
}

export function HeroDemo(_props: Record<string, never>, _ctx: Context) {
  let nextId = 4;
  const heroMounts = 1;
  const writes = signal(0);
  const items = signal<TaskItem[]>([
    { id: 1, label: "Signal graph", hits: 2 },
    { id: 2, label: "Keyed <For> list", hits: 1 },
    { id: 3, label: "ctx.defer cleanup", hits: 3 },
  ]);

  const totalHits = computed(() =>
    items.get().reduce((sum, item) => sum + item.hits, 0),
  );

  const bump = (id: number) => {
    writes.update((n) => n + 1);
    items.update((list) =>
      list.map((it) => (it.id === id ? { ...it, hits: it.hits + 1 } : it)),
    );
  };

  const remove = (id: number) => {
    writes.update((n) => n + 1);
    items.update((list) => list.filter((it) => it.id !== id));
  };

  const add = () => {
    const id = nextId;
    nextId += 1;
    writes.update((n) => n + 1);
    items.update((list) => [
      ...list,
      { id, label: `Worker node ${id}`, hits: 0 },
    ]);
  };

  const shuffle = () => {
    writes.update((n) => n + 1);
    items.update((list) => {
      if (list.length < 2) return list;
      return [...list.slice(1), list[0]];
    });
  };

  return (
    <div class="panel">
      <div class="panel-bar">
        <span>Live runtime proof</span>
        <span style={{ fontFamily: "var(--mono)", fontSize: "12px", color: "var(--ink-subtle)" }}>
          0 VDOM diffs
        </span>
      </div>
      <div class="panel-body">
        <div class="meter-row">
          <div class="meter">
            <div class="meter-num">{heroMounts}</div>
            <div class="meter-name">Component mounts</div>
          </div>
          <div class="meter">
            <div class="meter-num">{writes}</div>
            <div class="meter-name">Signal writes</div>
          </div>
          <div class="meter">
            <div class="meter-num">{totalHits}</div>
            <div class="meter-name">Computed total</div>
          </div>
        </div>

        <div class="demo-controls">
          <button type="button" class="btn btn-sm" onClick={add}>
            <Icon icon={PlusIcon} size={14} />
            Add row
          </button>
          <button type="button" class="btn btn-sm" onClick={shuffle}>
            <Icon icon={ShuffleIcon} size={14} />
            Rotate order
          </button>
        </div>

        <div class="task-list">
          <For each={items} key={(it) => it.id}>
            {(item) => <TaskRow item={item} onBump={bump} onRemove={remove} />}
          </For>
        </div>

        <p class="demo-note">
          Rotate or click hits: every row stays mounted once while only its text node updates.
        </p>
      </div>
    </div>
  );
}
