import { signal, type Context } from "underreact";
import { Icon } from "underreact/x/icon";
import { AlertDialog, createConfirm, Dialog } from "underreact/x/ui/dialog";
import { Tabs } from "underreact/x/ui/tabs";
import { Select } from "underreact/x/ui/select";
import { Popover } from "underreact/x/ui/popover";
import { CheckIcon, ChevronDownIcon, XIcon } from "../icons";

type RuntimeTarget = "wails" | "pwa" | "tauri";

const TARGET_OPTIONS = [
  { value: "wails" as const, label: "Wails / Swift WebView" },
  { value: "pwa" as const, label: "Offline-first PWA" },
  { value: "tauri" as const, label: "Tauri Desktop" },
];

const ROUTER_OPTIONS = [
  { value: "history", label: "History API (SPA / PWA)" },
  { value: "hash", label: "Hash routing (file:// / WebView)" },
  { value: "ssr", label: "Server-side rendering (not supported)", disabled: true },
  { value: "memory", label: "Memory router (tests)" },
];

export function UiShowcase(_props: Record<string, never>, _ctx: Context) {
  const target = signal<RuntimeTarget>("wails");
  const routerMode = signal<string>("history");
  const popoverOpen = signal(false);
  const dialogOpen = signal(false);
  const lastEvent = signal("Interact with Tabs, Select, Popover, or Dialog to inspect behavior.");
  const confirmCtrl = createConfirm<{ title: string; detail: string }>();

  const handleDestructiveAction = async () => {
    const ok = await confirmCtrl.confirm({
      title: "Reset workspace cache?",
      detail:
        "This AlertDialog sits on top of the outer Dialog. Press Escape once to close only this alert, keeping the outer Dialog open.",
    });
    lastEvent.set(
      ok
        ? "Confirm resolved true — cache reset simulated."
        : "Confirm resolved false — outer Dialog stayed intact.",
    );
  };

  return (
    <div class="workbench-grid">
      <div class="panel">
        <div class="panel-bar">
          <span>Interactive x/ui primitives</span>
          <span style={{ fontFamily: "var(--mono)", fontSize: "12px", color: "var(--ink-subtle)" }}>
            keyboard + ARIA + portal
          </span>
        </div>
        <div class="panel-body">
          <div class="field-stack">
            <div>
              <span class="field-label">underreact/x/ui/tabs (try Arrow keys, Home, End)</span>
              <Tabs
                value={target}
                onValueChange={(v) => {
                  target.set(v);
                  lastEvent.set(`Tabs switched to "${v}" with roving focus.`);
                }}
                options={TARGET_OPTIONS}
                class="tabs-list"
                tabClass="tabs-item"
                aria-label="Target runtime"
              />
            </div>

            <div>
              <span class="field-label">underreact/x/ui/select (skips disabled items, flips at viewport edge)</span>
              <Select
                value={routerMode}
                onValueChange={(v) => {
                  routerMode.set(v);
                  lastEvent.set(`Select picked "${v}" and returned focus to trigger.`);
                }}
                options={ROUTER_OPTIONS}
                placeholder="Choose router mode"
                aria-label="Router mode"
                class="select-trigger"
                contentClass="select-content"
                optionClass="select-item"
                renderIcon={() => <Icon icon={ChevronDownIcon} size={15} />}
                renderIndicator={() => <Icon icon={CheckIcon} size={14} strokeWidth={2.5} />}
              />
            </div>

            <div>
              <span class="field-label">underreact/x/ui/popover (viewport flip &amp; align + outside click + Escape)</span>
              <Popover
                open={popoverOpen}
                onOpenChange={(next) => {
                  popoverOpen.set(next);
                  lastEvent.set(
                    next
                      ? "Opened Popover (anchored with viewport flip)."
                      : "Closed Popover and restored focus to trigger.",
                  );
                }}
                side="bottom"
                align="start"
                role="menu"
                trigger="Quick actions"
                triggerClass="btn"
                contentClass="popover-content"
              >
                {({ close }) => (
                  <div>
                    <div class="popover-header">Workspace actions</div>
                    <div class="popover-actions">
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          target.set("wails");
                          routerMode.set("history");
                          lastEvent.set("Popover action: reset defaults.");
                          close();
                        }}
                      >
                        Reset defaults
                      </button>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          close();
                          dialogOpen.set(true);
                          lastEvent.set("Popover action: opened Dialog.");
                        }}
                      >
                        Open settings dialog…
                      </button>
                    </div>
                  </div>
                )}
              </Popover>
            </div>

            <div>
              <span class="field-label">underreact/x/ui/dialog (nested LIFO Escape + scroll lock + focus restore)</span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                <button
                  type="button"
                  class="btn btn-primary"
                  onClick={() => {
                    dialogOpen.set(true);
                    lastEvent.set("Opened Dialog (body scroll locked).");
                  }}
                >
                  Open Dialog
                </button>
                <button
                  type="button"
                  class="btn"
                  onClick={handleDestructiveAction}
                >
                  Open AlertDialog
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-bar">
          <span>Live state readout</span>
        </div>
        <div class="panel-body">
          <pre class="status-log">
            {() =>
              [
                `target:      "${target.get()}"`,
                `routerMode:  "${routerMode.get()}"`,
                `popoverOpen: ${popoverOpen.get()}`,
                `dialogOpen:  ${dialogOpen.get()}`,
                `alertOpen:   ${confirmCtrl.current.get() !== null}`,
                ``,
                `lastEvent:`,
                `  ${lastEvent.get()}`,
              ].join("\n")
            }
          </pre>
        </div>
      </div>

      <Dialog
        open={dialogOpen}
        onClose={() => {
          dialogOpen.set(false);
          lastEvent.set("Closed Dialog — scroll unlocked and trigger focus restored.");
        }}
        overlayClass="dialog-overlay"
        contentClass="dialog-content"
        aria-label="Workspace settings"
      >
        <div class="dialog-header">
          <h3 class="dialog-title">Workspace settings</h3>
          <button
            type="button"
            class="btn btn-icon"
            aria-label="Close dialog"
            onClick={() => dialogOpen.set(false)}
          >
            <Icon icon={XIcon} size={16} />
          </button>
        </div>
        <div class="dialog-body">
          <p style={{ marginTop: "0px" }}>
            This dialog is rendered through <code>underreact/x/ui/portal</code> with
            reference-counted scroll lock and a LIFO Escape stack.
          </p>
          <p style={{ marginBottom: "0px" }}>
            Open the nested AlertDialog below, then press <code>Escape</code> twice to
            watch overlays unwind one layer at a time.
          </p>
        </div>
        <div class="dialog-footer">
          <button type="button" class="btn" onClick={() => dialogOpen.set(false)}>
            Close
          </button>
          <button
            type="button"
            class="btn btn-danger"
            onClick={handleDestructiveAction}
          >
            Trigger nested AlertDialog
          </button>
        </div>
      </Dialog>

      <AlertDialog
        open={() => confirmCtrl.current.get() !== null}
        onClose={() => confirmCtrl.resolve(false)}
        overlayClass="dialog-overlay"
        contentClass="dialog-content"
        aria-label="Confirm action"
      >
        <>
          {() => {
            const payload = confirmCtrl.current.get();
            if (!payload) return null;
            return (
              <>
                <div class="dialog-header">
                  <h3 class="dialog-title">{payload.title}</h3>
                </div>
                <div class="dialog-body">
                  <p style={{ margin: "0px" }}>{payload.detail}</p>
                </div>
                <div class="dialog-footer">
                  <button
                    type="button"
                    class="btn"
                    onClick={() => confirmCtrl.resolve(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    class="btn btn-danger"
                    onClick={() => confirmCtrl.resolve(true)}
                  >
                    Confirm reset
                  </button>
                </div>
              </>
            );
          }}
        </>
      </AlertDialog>
    </div>
  );
}
