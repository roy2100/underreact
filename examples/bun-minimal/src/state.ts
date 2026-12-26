import { batch, computed, signal } from "underreact";

export type Filter = "all" | "active" | "done";

export interface Task {
  id: number;
  title: string;
  done: boolean;
}

export function createTaskStore(initial: readonly Task[] = []) {
  let nextId = initial.reduce((max, t) => Math.max(max, t.id), 0) + 1;

  const tasks = signal<readonly Task[]>(initial);
  const filter = signal<Filter>("all");
  const draft = signal("");

  const visibleTasks = computed(() => {
    const mode = filter.get();
    const list = tasks.get();
    if (mode === "active") return list.filter((t) => !t.done);
    if (mode === "done") return list.filter((t) => t.done);
    return list;
  });

  const remainingCount = computed(() =>
    tasks.get().filter((t) => !t.done).length
  );

  const completedCount = computed(() =>
    tasks.get().length - remainingCount.get()
  );

  function addTask(rawTitle?: string): boolean {
    const title = (rawTitle ?? draft.peek()).trim();
    if (!title) return false;
    batch(() => {
      tasks.update((list) => [...list, { id: nextId++, title, done: false }]);
      if (rawTitle === undefined) draft.set("");
    });
    return true;
  }

  function toggleTask(id: number): void {
    tasks.update((list) =>
      list.map((t) => (t.id === id ? { ...t, done: !t.done } : t))
    );
  }

  function removeTask(id: number): void {
    tasks.update((list) => list.filter((t) => t.id !== id));
  }

  function clearCompleted(): void {
    tasks.update((list) => list.filter((t) => !t.done));
  }

  return {
    tasks,
    filter,
    draft,
    visibleTasks,
    remainingCount,
    completedCount,
    addTask,
    toggleTask,
    removeTask,
    clearCompleted,
  };
}
