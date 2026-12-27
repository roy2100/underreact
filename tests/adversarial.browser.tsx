import { createRouter, For, mount, signal } from "underreact";
import { Dialog } from "underreact/x/ui/dialog";
import { Select } from "underreact/x/ui/select";

const host = document.body;
const options = ["a", "b"].map(value => ({ value, label: value }));

function check(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

function key(key: string, target: EventTarget = document) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

export function M04_foreignObject() {
  const target = document.createElementNS("http://www.w3.org/2000/svg", "foreignObject");
  mount(target, <div />);
  check(target.firstElementChild instanceof HTMLDivElement, "Expected an HTML div");
}

export function M05_foreignNode() {
  const frame = document.createElement("iframe");
  host.append(frame);
  const span = frame.contentDocument!.createElement("span");
  mount(host, span);
  check(host.lastChild === span, "Node identity lost across realms");
}

export function M06_reusedOptions() {
  const items = signal(["a", "b"]);
  mount(host, <select value="b">
    <For each={items} key={(_, i) => i}>{x => <option value={x}>{x}</option>}</For>
  </select>);
  items.set(["b", "a"]);
  check(host.querySelector("select")!.value === "b", "Reused options changed selection");
}

export function M07_optionGroup() {
  const items = signal(["a"]);
  mount(host, <select value="b"><optgroup label="items">
    <For each={items} key={x => x}>{x => <option value={x}>{x}</option>}</For>
  </optgroup></select>);
  items.set(["a", "b"]);
  check(host.querySelector("select")!.value === "b", "New grouped option not selected");
}

export function M08_rangeOrder() {
  mount(host, <input type="range" value="150" max="200" />);
  check(host.querySelector("input")!.value === "150", "Premature range clamping");
}

export function M09_emptyHidden() {
  mount(host, <div hidden="">secret</div>);
  check(!!host.querySelector("div")!.hidden, "Empty hidden attribute removed");
}

export function M10_routerMode() {
  const r = createRouter({ mode: "memory" });
  mount(host, <r.Router routes={[]} />);
  const stop = mount(host, <r.Router routes={[]} mode="history" />);
  stop();
  r.navigate("/local");
  check(location.pathname === "/", "Unmounted history override leaked");
  try {
    mount(host, <r.Router mode="history" routes={[]} fallback={() => { throw new Error("fail"); }} />);
  } catch (err) {
    check((err as Error).message === "fail", "Unexpected mount failure");
  }
  check(r.currentRoute.peek() === "/local", "Failed mount replaced the memory route");
  r.navigate("/still-local");
  check(location.pathname === "/", "Failed history override leaked");
}

export function M11_staticUnicode() {
  const r = createRouter({ mode: "history" });
  mount(host, <r.Router routes={[{ path: "/设置", component: () => "ok" }]} />);
  r.navigate("/设置");
  check(host.textContent === "ok", "Static Unicode route missed");
}

export function M12_disabledWhileOpen() {
  const disabled = signal(false);
  const changes: string[] = [];
  mount(host, <Select options={options} value="a" disabled={disabled} onValueChange={v => changes.push(v)} />);
  host.querySelector("button")!.click();
  disabled.set(true);
  key("ArrowDown");
  key("Enter");
  check(!changes.length && !host.querySelector("[role=listbox]"), "Disabled menu still active");
}

export function M13_keyboardHandoff() {
  const calls: number[] = [];
  mount(host, <>
    <Select options={options} value="a" onValueChange={() => calls.push(1)} />
    <Select options={options} value="a" onValueChange={() => calls.push(2)} />
  </>);
  for (const trigger of host.querySelectorAll("button")) {
    trigger.focus();
    key("ArrowDown", trigger);
  }
  key("Enter", document.activeElement!);
  check(calls.join() === "2", "Unexpected submissions: " + calls.join());
}

export function M14_escapeBarrier() {
  const outer = signal(true);
  mount(host, <Dialog open={outer} onClose={() => outer.set(false)}>
    <Dialog open closeOnEscape={false} onClose={() => {}} />
  </Dialog>);
  key("Escape");
  check(host.querySelectorAll("[role=dialog]").length === 2, "Escape dismissed the outer dialog");
}

export function M15_focusOrder() {
  const a = signal(false);
  const b = signal(false);
  mount(host, <>
    <button>open</button>
    <Dialog open={a} onClose={() => a.set(false)}><button id="a">A</button></Dialog>
    <Dialog open={b} onClose={() => b.set(false)}><button id="b">B</button></Dialog>
  </>);
  const trigger = host.querySelector("button")!;
  trigger.focus();
  a.set(true);
  document.getElementById("a")!.focus();
  b.set(true);
  document.getElementById("b")!.focus();
  a.set(false);
  check(document.activeElement?.id === "b", "Focus stolen from top dialog");
  b.set(false);
  check(document.activeElement === trigger, "Original trigger not restored");
}
