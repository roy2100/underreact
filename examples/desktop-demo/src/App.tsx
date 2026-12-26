import {
  For,
  Router,
  computed,
  currentRoute,
  navigate,
  signal,
  type Context,
} from "underreact";
import {
  forceIpcError,
  ipcSearchNotes,
  ipcStats,
  notesStore,
  type Note,
} from "./ipc";

const selectedNoteId = signal<string | null>("n-1");
const searchInput = signal("");
const debouncedQuery = signal("");
const isModalOpen = signal(false);
const activeEscListeners = signal(0);

function IconNote(_props: Record<string, never>, _ctx: Context) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </svg>
  );
}

function IconSettings(_props: Record<string, never>, _ctx: Context) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function IconSearch(_props: Record<string, never>, _ctx: Context) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function NewNoteModal(props: { onClose: () => void; onCreated: (note: Note) => void }, ctx: Context) {
  const title = signal("");
  const body = signal("");
  let titleInputEl: HTMLInputElement | null = null;

  ctx.onMount(() => {
    titleInputEl?.focus();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      props.onClose();
    }
  };

  window.addEventListener("keydown", onKeyDown);
  activeEscListeners.update((n) => n + 1);
  ctx.defer(() => {
    window.removeEventListener("keydown", onKeyDown);
    activeEscListeners.update((n) => n - 1);
  });

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = title.peek().trim();
    if (!trimmed) return;
    const created: Note = {
      id: `n-${Date.now()}`,
      title: trimmed,
      body: body.peek().trim(),
      updatedAt: new Date().toTimeString().slice(0, 5),
    };
    props.onCreated(created);
    props.onClose();
  };

  return (
    <div class="modal-backdrop" data-testid="new-note-modal">
      <form class="modal-card" onSubmit={submit}>
        <h3 style="margin: 0;">New Note</h3>
        <div class="field">
          <label htmlFor="modal-title">Title</label>
          <input
            ref={(el) => {
              titleInputEl = el;
            }}
            id="modal-title"
            data-testid="modal-title-input"
            placeholder="Note title..."
            value={title}
            onInput={(e) => title.set((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="field">
          <label htmlFor="modal-body">Content</label>
          <textarea
            id="modal-body"
            data-testid="modal-body-input"
            rows={4}
            placeholder="Write something..."
            value={body}
            onInput={(e) => body.set((e.target as HTMLTextAreaElement).value)}
          />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" onClick={props.onClose}>
            Cancel (Esc)
          </button>
          <button type="submit" class="btn btn-primary" data-testid="modal-save-btn">
            Create
          </button>
        </div>
      </form>
    </div>
  );
}

function NotesPage(_props: { params: Record<string, string> }, ctx: Context) {
  const searchSource = computed(() => ({
    q: debouncedQuery.get(),
    version: notesStore.get().length,
  }));

  const searchRes = ctx.resource(searchSource, (src, abortSignal) =>
    ipcSearchNotes(src.q, abortSignal),
  );

  const visibleNotes = computed<Note[]>(() => {
    const live = notesStore.get();
    const data = searchRes.data.get();
    if (!data) return live;
    const ids = new Set(data.map((n) => n.id));
    return live.filter((n) => ids.has(n.id));
  });

  const selectedNote = computed<Note | undefined>(() => {
    const id = selectedNoteId.get();
    return notesStore.get().find((n) => n.id === id);
  });

  const updateSelected = (patch: Partial<Pick<Note, "title" | "body">>) => {
    const id = selectedNoteId.peek();
    if (!id) return;
    notesStore.update((list) =>
      list.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    );
  };

  const deleteNote = (id: string) => {
    notesStore.update((list) => list.filter((n) => n.id !== id));
    if (selectedNoteId.peek() === id) {
      const remaining = notesStore.peek();
      selectedNoteId.set(remaining.length > 0 ? remaining[0].id : null);
    }
  };

  return (
    <div class="master-detail">
      <div class="list-pane" data-testid="notes-list">
        {() =>
          searchRes.loading.get() ? (
            <div class="status-banner status-loading" data-testid="ipc-loading">
              Searching IPC...
            </div>
          ) : null
        }
        {() => {
          const error = searchRes.err.get();
          return error ? (
            <div class="status-banner status-error" data-testid="ipc-error">
              <span>{error.message}</span>
              <button
                class="btn"
                data-testid="ipc-retry-btn"
                onClick={() => {
                  forceIpcError.set(false);
                  searchRes.reload();
                }}
              >
                Retry
              </button>
            </div>
          ) : null;
        }}
        <For each={visibleNotes} key={(n) => n.id}>
          {(note) => {
            const noteId = note.peek().id;
            return (
              <div
                class={() =>
                  selectedNoteId.get() === noteId
                    ? "note-item selected"
                    : "note-item"
                }
                data-note-id={noteId}
                onClick={() => selectedNoteId.set(noteId)}
              >
                <div>
                  <div class="note-title">{() => note.get().title}</div>
                  <div class="note-preview">{() => note.get().body}</div>
                </div>
                <button
                  class="btn btn-danger"
                  data-testid={`delete-${noteId}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteNote(noteId);
                  }}
                >
                  ×
                </button>
              </div>
            );
          }}
        </For>
      </div>

      <div class="detail-pane" data-testid="detail-pane">
        {() => {
          if (selectedNoteId.get() === null) {
            return <p style="color: var(--muted);">Select or create a note.</p>;
          }
          return (
            <>
              <input
                class="detail-title-input"
                data-testid="detail-title-input"
                value={() => selectedNote.get()?.title ?? ""}
                onInput={(e) =>
                  updateSelected({ title: (e.target as HTMLInputElement).value })
                }
              />
              <textarea
                class="detail-body-input"
                data-testid="detail-body-input"
                value={() => selectedNote.get()?.body ?? ""}
                onInput={(e) =>
                  updateSelected({ body: (e.target as HTMLTextAreaElement).value })
                }
              />
            </>
          );
        }}
      </div>
    </div>
  );
}

function SettingsPage(_props: { params: Record<string, string> }, _ctx: Context) {
  return (
    <div class="page-card" data-testid="settings-page">
      <h2 style="margin-top: 0;">Desktop IPC & Runtime Diagnostics</h2>
      <p style="color: var(--muted);">
        Zero Virtual DOM · Explicit Context · AbortSignal IPC Cancellation
      </p>
      <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
        <input
          type="checkbox"
          data-testid="toggle-ipc-error"
          checked={forceIpcError}
          onChange={(e) =>
            forceIpcError.set((e.target as HTMLInputElement).checked)
          }
        />
        <span>Simulate IPC error on next search</span>
      </label>
      <div style="margin-top: 16px; display: flex; gap: 10px;">
        <span class="badge" data-testid="stat-total">
          {() => `IPC Calls: ${ipcStats.get().totalCalls}`}
        </span>
        <span class="badge" data-testid="stat-aborted">
          {() => `Aborted: ${ipcStats.get().abortedCalls}`}
        </span>
        <span class="badge" data-testid="stat-esc">
          {() => `Esc Listeners: ${activeEscListeners.get()}`}
        </span>
      </div>
    </div>
  );
}

export function App(_props: Record<string, never>, ctx: Context) {
  // Debounce search input -> debouncedQuery using explicit ctx.watch + onCleanup
  ctx.watch(searchInput, (val, onCleanup) => {
    const timer = setTimeout(() => {
      debouncedQuery.set(val);
    }, 60);
    onCleanup(() => clearTimeout(timer));
  });

  return (
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">
          <IconNote />
          <span>UnderNotes</span>
        </div>
        <button
          class={() =>
            currentRoute.get() === "/" || currentRoute.get() === "/notes"
              ? "nav-btn active"
              : "nav-btn"
          }
          data-testid="nav-notes"
          onClick={() => navigate("/notes")}
        >
          <IconNote />
          <span>Notes</span>
        </button>
        <button
          class={() =>
            currentRoute.get() === "/settings" ? "nav-btn active" : "nav-btn"
          }
          data-testid="nav-settings"
          onClick={() => navigate("/settings")}
        >
          <IconSettings />
          <span>Settings</span>
        </button>
        <div class="sidebar-footer">
          <div data-testid="footer-esc-count">
            {() => `Active Esc listeners: ${activeEscListeners.get()}`}
          </div>
          <div data-testid="footer-aborted-count">
            {() => `Aborted IPC: ${ipcStats.get().abortedCalls}`}
          </div>
        </div>
      </aside>

      <div class="workspace">
        <header class="topbar">
          <div class="search-wrap">
            <IconSearch />
            <input
              class="search-input"
              data-testid="search-input"
              placeholder="Search notes (type 'error' to test retry)..."
              value={searchInput}
              onInput={(e) =>
                searchInput.set((e.target as HTMLInputElement).value)
              }
            />
          </div>
          <button
            class="btn btn-primary"
            data-testid="new-note-btn"
            onClick={() => isModalOpen.set(true)}
          >
            + New Note
          </button>
        </header>

        <main class="content">
          <Router
            routes={[
              { path: "/", component: NotesPage },
              { path: "/notes", component: NotesPage },
              { path: "/settings", component: SettingsPage },
            ]}
            fallback={({ path }) => (
              <div class="page-card">Route not found: {path}</div>
            )}
          />
        </main>
      </div>

      {() =>
        isModalOpen.get() ? (
          <NewNoteModal
            onClose={() => isModalOpen.set(false)}
            onCreated={(note) => {
              notesStore.update((list) => [note, ...list]);
              selectedNoteId.set(note.id);
              navigate("/notes");
            }}
          />
        ) : null
      }
    </div>
  );
}
