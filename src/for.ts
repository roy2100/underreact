import { type Context } from "./context";
import {
  insertNodesBefore,
  materializeChild,
  removeNodes,
  SVG_NS,
  type ChildValue,
  type JSXElement,
} from "./dom";
import { effect, isSignal, untrack, type ReadonlySignal } from "./signal";

export interface ForProps<T> {
  each: ReadonlySignal<readonly T[]> | (() => readonly T[]);
  key: (item: T, index: number) => string | number;
  children: (item: T, itemCtx: Context) => ChildValue;
}

interface KeyedEntry {
  ctx: Context;
  nodes: Node[];
}

export function For<T>(props: ForProps<T>, ctx: Context): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const anchor = document.createComment("for");
  fragment.appendChild(anchor);

  const entries = new Map<string | number, KeyedEntry>();
  let orderedKeys: Array<string | number> = [];
  let initialized = false;

  const each = props.each;
  const getItems = isSignal(each) ? () => each.get() : each;

  const disposeEffect = effect(() => {
    const items = getItems() ?? [];
    const nextKeys: Array<string | number> = [];
    const nextKeySet = new Set<string | number>();

    for (let i = 0; i < items.length; i += 1) {
      const k = props.key(items[i], i);
      nextKeys.push(k);
      nextKeySet.add(k);
    }

    // 1. Dispose and remove entries whose keys are no longer present.
    for (let i = 0; i < orderedKeys.length; i += 1) {
      const oldKey = orderedKeys[i];
      if (!nextKeySet.has(oldKey)) {
        const oldEntry = entries.get(oldKey);
        if (oldEntry !== undefined) {
          oldEntry.ctx.dispose();
          removeNodes(oldEntry.nodes);
          entries.delete(oldKey);
        }
      }
    }

    const parent = initialized ? anchor.parentNode : fragment;
    const isSvg =
      parent instanceof Element && parent.namespaceURI === SVG_NS;

    // 2. Create missing entries and reorder nodes in reverse relative to anchor.
    // Iterating from the end lets us use a moving cursor (`cursor`) so each
    // existing DOM node is only moved if it is not already in the right slot.
    let cursor: Node = anchor;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const k = nextKeys[i];
      let entry = entries.get(k);
      if (entry === undefined) {
        const itemCtx = ctx.derive();
        const item = items[i];
        const nodes = untrack(() =>
          materializeChild(props.children(item, itemCtx), itemCtx, isSvg),
        );
        entry = { ctx: itemCtx, nodes };
        entries.set(k, entry);
      }

      if (parent !== null) {
        const { nodes } = entry;
        for (let j = nodes.length - 1; j >= 0; j -= 1) {
          const node = nodes[j];
          if (node.nextSibling !== cursor) {
            parent.insertBefore(node, cursor);
          }
          cursor = node;
        }
      }
    }

    orderedKeys = nextKeys;
  });

  initialized = true;

  ctx.defer(() => {
    disposeEffect();
    for (const entry of entries.values()) {
      entry.ctx.dispose();
    }
    entries.clear();
  });

  return fragment;
}

export type { JSXElement };
