import {
  computed,
  read,
  signal,
  type ChildValue,
  type Context,
  type MaybeReactive,
  type ReadonlySignal,
} from "underreact";
import { jsx } from "underreact/jsx-runtime";
import { bindPortal } from "./portal";

export type PopoverSide = "top" | "bottom" | "left" | "right";
export type PopoverAlign = "start" | "center" | "end";

export interface PopoverTriggerAPI {
  readonly open: ReadonlySignal<boolean>;
  toggle: () => void;
  setOpen: (next: boolean) => void;
  anchorRef: (el: Element | null) => void;
}

export interface PopoverProps {
  open?: MaybeReactive<boolean>;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  side?: PopoverSide;
  align?: PopoverAlign;
  sideOffset?: number;
  collisionPadding?: number;
  closeOnOutsideClick?: boolean;
  closeOnEscape?: boolean;
  restoreFocus?: boolean;
  container?: HTMLElement;
  renderTrigger?: (api: PopoverTriggerAPI) => ChildValue;
  trigger?: ChildValue;
  triggerClass?: MaybeReactive<string | undefined>;
  triggerTitle?: MaybeReactive<string | undefined>;
  "aria-label"?: MaybeReactive<string | undefined>;
  disabled?: MaybeReactive<boolean | undefined>;
  contentClass?: MaybeReactive<string | undefined>;
  contentStyle?: MaybeReactive<
    string | Record<string, string | number | null | undefined> | undefined
  >;
  role?: string;
  render?: (api: { close: () => void }, ctx: Context) => ChildValue;
  children?: ChildValue | ((api: { close: () => void }, ctx: Context) => ChildValue);
}

function computePosition(
  anchor: DOMRect,
  content: DOMRect,
  side: PopoverSide,
  align: PopoverAlign,
  offset: number,
  pad: number,
): { top: number; left: number; placedSide: PopoverSide } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cw = content.width || 160;
  const ch = content.height || 80;

  let placedSide = side;
  if (side === "bottom") {
    const below = vh - anchor.bottom - offset - pad;
    const above = anchor.top - offset - pad;
    if (below < ch && above > below) placedSide = "top";
  } else if (side === "top") {
    const above = anchor.top - offset - pad;
    const below = vh - anchor.bottom - offset - pad;
    if (above < ch && below > above) placedSide = "bottom";
  } else if (side === "right") {
    const right = vw - anchor.right - offset - pad;
    const left = anchor.left - offset - pad;
    if (right < cw && left > right) placedSide = "left";
  } else if (side === "left") {
    const left = anchor.left - offset - pad;
    const right = vw - anchor.right - offset - pad;
    if (left < cw && right > left) placedSide = "right";
  }

  let top = 0;
  let left = 0;

  if (placedSide === "bottom" || placedSide === "top") {
    top = placedSide === "bottom" ? anchor.bottom + offset : anchor.top - ch - offset;
    if (align === "start") left = anchor.left;
    else if (align === "end") left = anchor.right - cw;
    else left = anchor.left + (anchor.width - cw) / 2;
  } else {
    left = placedSide === "right" ? anchor.right + offset : anchor.left - cw - offset;
    if (align === "start") top = anchor.top;
    else if (align === "end") top = anchor.bottom - ch;
    else top = anchor.top + (anchor.height - ch) / 2;
  }

  top = Math.max(pad, Math.min(top, Math.max(pad, vh - ch - pad)));
  left = Math.max(pad, Math.min(left, Math.max(pad, vw - cw - pad)));

  return { top, left, placedSide };
}

export function Popover(props: PopoverProps, ctx: Context): ChildValue {
  const isControlled = props.open !== undefined;
  const internalOpen = signal(Boolean(props.defaultOpen));
  const isOpen = computed(() =>
    isControlled ? Boolean(read(props.open!)) : internalOpen.get(),
  );

  const side = props.side ?? "bottom";
  const align = props.align ?? "center";
  const sideOffset = props.sideOffset ?? 6;
  const collisionPadding = props.collisionPadding ?? 8;
  const closeOnOutsideClick = props.closeOnOutsideClick ?? true;
  const closeOnEscape = props.closeOnEscape ?? true;
  const restoreFocus = props.restoreFocus ?? true;

  let anchorEl: Element | null = null;
  let contentEl: HTMLDivElement | null = null;

  const setOpen = (next: boolean) => {
    if (next && props.disabled && read(props.disabled)) return;
    if (!isControlled) internalOpen.set(next);
    props.onOpenChange?.(next);
  };

  const close = () => setOpen(false);
  const toggle = () => setOpen(!isOpen.peek());

  const positionContent = () => {
    if (!anchorEl || !contentEl || typeof window === "undefined") return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const contentRect = contentEl.getBoundingClientRect();
    const { top, left, placedSide } = computePosition(
      anchorRect,
      contentRect,
      side,
      align,
      sideOffset,
      collisionPadding,
    );
    contentEl.style.top = `${Math.round(top)}px`;
    contentEl.style.left = `${Math.round(left)}px`;
    contentEl.setAttribute("data-side", placedSide);
    contentEl.setAttribute("data-align", align);
  };

  bindPortal(
    ctx,
    isOpen,
    (portalCtx) => {
      if (props.disabled !== undefined) {
        portalCtx.watch(
          () => Boolean(read(props.disabled)),
          (disabled) => {
            if (disabled) close();
          },
          { immediate: true },
        );
      }

      const onDocPointerDown = (e: MouseEvent) => {
        if (!closeOnOutsideClick) return;
        const target = e.target as Node | null;
        if (anchorEl?.contains(target) || contentEl?.contains(target)) return;
        close();
      };

      const onScrollOrResize = (e: Event) => {
        if (contentEl && e.target instanceof Node && contentEl.contains(e.target)) {
          return;
        }
        positionContent();
      };

      document.addEventListener("mousedown", onDocPointerDown);
      window.addEventListener("resize", onScrollOrResize);
      window.addEventListener("scroll", onScrollOrResize, true);
      portalCtx.defer(() => {
        document.removeEventListener("mousedown", onDocPointerDown);
        window.removeEventListener("resize", onScrollOrResize);
        window.removeEventListener("scroll", onScrollOrResize, true);
        contentEl = null;
      });

      portalCtx.onMount(() => {
        positionContent();
      });

      const body = props.render
        ? props.render({ close }, portalCtx)
        : typeof props.children === "function" && props.children.length > 0
          ? (
              props.children as (
                api: { close: () => void },
                ctx: Context,
              ) => ChildValue
            )({ close }, portalCtx)
          : ((props.children as ChildValue) ?? null);

      return jsx("div", {
        ref: (el: Element) => {
          contentEl = el as HTMLDivElement;
        },
        role: props.role,
        "data-state": "open",
        "data-side": side,
        "data-align": align,
        "data-popover-content": "",
        class: props.contentClass,
        style: {
          position: "fixed",
          top: "0px",
          left: "0px",
          zIndex: "200",
        },
        children: body,
      });
    },
    {
      container: props.container,
      restoreFocus,
      onEscape: closeOnEscape ? close : undefined,
    },
  );

  if (props.renderTrigger) {
    return props.renderTrigger({
      open: isOpen,
      toggle,
      setOpen,
      anchorRef: (el) => {
        anchorEl = el;
      },
    });
  }

  return jsx("button", {
    ref: (el: Element) => {
      anchorEl = el;
    },
    type: "button",
    disabled: props.disabled,
    "aria-expanded": isOpen,
    "aria-haspopup": "dialog",
    "aria-label": props["aria-label"],
    title: props.triggerTitle,
    "data-state": () => (isOpen.get() ? "open" : "closed"),
    class: props.triggerClass,
    onClick: toggle,
    children: props.trigger ?? null,
  });
}
