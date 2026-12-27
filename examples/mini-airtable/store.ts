/// <reference types="vite/client" />
import { batch, computed, signal, type Signal } from "underreact";

export const statuses = ["Todo", "Doing", "Done"] as const;
export type Status = typeof statuses[number];

const length = import.meta.env.MODE === "benchmark" ? Number(location.search.slice(1)) || 100 : 100;
export const rows = Array.from({ length }, (_, i) => {
  const price = signal(10 + (i * 17) % 90);
  const qty = signal(1 + i % 9);
  return {
    id: String(i + 1),
    title: signal(`Task ${i + 1}`),
    status: signal<Status>(statuses[i % 3]),
    price,
    qty,
    total: computed(() => price.get() * qty.get()),
  };
});

export type Row = typeof rows[number];
export const sum = computed(() => rows.reduce((n, row) => n + row.total.get(), 0));
export const mounts = signal(0);

type Change = { undo(): void; redo(): void };
const past = signal<Change[]>([]);
const future = signal<Change[]>([]);
export const undoCount = computed(() => past.get().length);
export const redoCount = computed(() => future.get().length);

// Numeric previews already changed the signal, so pass its value at focus.
export function commit<T>(field: Signal<T>, next: T, before = field.peek()) {
  batch(() => {
    field.set(next);
    if (before === next) return;
    const change = { undo: () => field.set(before), redo: () => field.set(next) };
    past.update(stack => [...stack.slice(-49), change]);
    future.set([]);
  });
}

export function replay(direction: "undo" | "redo") {
  const [from, to] = direction === "undo" ? [past, future] : [future, past];
  const change = from.peek().at(-1);
  if (!change) return;
  batch(() => {
    change[direction]();
    from.update(stack => stack.slice(0, -1));
    to.update(stack => [...stack, change]);
  });
}
