import { describe, expect, test } from "bun:test";
import { createTaskStore } from "../src/state";

describe("createTaskStore", () => {
  test("adds, toggles, and filters tasks reactively", () => {
    const store = createTaskStore();

    expect(store.addTask("  ")).toBe(false);
    expect(store.addTask("Ship zero-dep build")).toBe(true);
    expect(store.addTask("Write bun test")).toBe(true);
    expect(store.remainingCount.get()).toBe(2);
    expect(store.completedCount.get()).toBe(0);

    const firstId = store.tasks.peek()[0].id;
    store.toggleTask(firstId);
    expect(store.remainingCount.get()).toBe(1);
    expect(store.completedCount.get()).toBe(1);

    store.filter.set("active");
    expect(store.visibleTasks.get().map((t) => t.title)).toEqual([
      "Write bun test",
    ]);

    store.filter.set("done");
    expect(store.visibleTasks.get().map((t) => t.title)).toEqual([
      "Ship zero-dep build",
    ]);
  });

  test("clears draft on submit and removes completed tasks", () => {
    const store = createTaskStore([
      { id: 1, title: "Done item", done: true },
      { id: 2, title: "Open item", done: false },
    ]);

    store.draft.set("New item");
    expect(store.addTask()).toBe(true);
    expect(store.draft.get()).toBe("");
    expect(store.tasks.get().length).toBe(3);

    store.clearCompleted();
    expect(store.tasks.get().map((t) => t.title)).toEqual([
      "Open item",
      "New item",
    ]);
  });
});
