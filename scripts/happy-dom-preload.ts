import { Window } from "happy-dom";

const win = new Window({ url: "http://localhost/" }) as unknown as Record<string, unknown>;

const DOM_GLOBALS = [
  "window",
  "document",
  "navigator",
  "location",
  "history",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLButtonElement",
  "SVGElement",
  "Element",
  "Node",
  "Text",
  "Comment",
  "DocumentFragment",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "FocusEvent",
  "InputEvent",
  "PopStateEvent",
  "HashChangeEvent",
  "MutationObserver",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "DOMParser",
  "NodeFilter",
] as const;

const registerGlobal = (key: string): void => {
  if (win[key] !== undefined) {
    Object.defineProperty(globalThis, key, {
      value: win[key],
      configurable: true,
      writable: true,
    });
  }
};

for (const key of DOM_GLOBALS) {
  registerGlobal(key);
}

for (const key of Object.getOwnPropertyNames(win)) {
  if (/^(HTML|SVG).*Element$/.test(key) && !(key in globalThis)) {
    registerGlobal(key);
  }
}
