import { signal } from "underreact";

export interface Note {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}

export const notesStore = signal<Note[]>([
  {
    id: "n-1",
    title: "underreact Design Principles",
    body: "Explicit ctx, zero Proxy magic, fine-grained Signal updates, and zero Virtual DOM.",
    updatedAt: "10:00",
  },
  {
    id: "n-2",
    title: "Wails / Tauri IPC Checklist",
    body: "Always pass AbortSignal to IPC wrappers and cancel stale requests on rapid search.",
    updatedAt: "10:15",
  },
  {
    id: "n-3",
    title: "Release v0.1.0 Notes",
    body: "Source-distributed TypeScript package with zero runtime dependencies.",
    updatedAt: "10:42",
  },
]);

export const ipcStats = signal({ totalCalls: 0, abortedCalls: 0 });
export const forceIpcError = signal(false);

/**
 * Simulates a Wails / Tauri async IPC search command with latency,
 * AbortSignal cancellation, and optional error injection for retry testing.
 */
export function ipcSearchNotes(
  query: string,
  abortSignal: AbortSignal,
): Promise<Note[]> {
  ipcStats.update((s) => ({ ...s, totalCalls: s.totalCalls + 1 }));

  return new Promise<Note[]>((resolve, reject) => {
    const delayMs = query.trim() ? 90 : 30;
    const timer = setTimeout(() => {
      if (abortSignal.aborted) return;
      if (forceIpcError.peek() || query.trim().toLowerCase() === "error") {
        reject(new Error("Simulated IPC timeout — please retry"));
        return;
      }
      const q = query.trim().toLowerCase();
      const list = notesStore.peek();
      const filtered = q
        ? list.filter(
            (n) =>
              n.title.toLowerCase().includes(q) ||
              n.body.toLowerCase().includes(q),
          )
        : list;
      resolve(filtered);
    }, delayMs);

    abortSignal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        ipcStats.update((s) => ({ ...s, abortedCalls: s.abortedCalls + 1 }));
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}
