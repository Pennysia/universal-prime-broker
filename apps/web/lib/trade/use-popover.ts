"use client";

import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

const HOVER_CLOSE_DELAY_MS = 110;
export const DROPDOWN_EXIT_MS = 150;

export type DropdownState = "open" | "closing";

/**
 * Keeps a dropdown/popover mounted for its CSS close animation (`DROPDOWN_EXIT_MS`), while
 * emitting nothing on SSR or initial closed state so hidden markup is never rendered.
 */
export function usePresence(
  open: boolean,
  exitMs: number = DROPDOWN_EXIT_MS,
): {
  readonly mounted: boolean;
  readonly state: DropdownState;
} {
  const [keepMounted, setKeepMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setKeepMounted(true);
      return;
    }
    if (!keepMounted) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      setKeepMounted(false);
      return;
    }
    const id = window.setTimeout(() => setKeepMounted(false), exitMs);
    return () => window.clearTimeout(id);
  }, [open, keepMounted, exitMs]);

  return {
    mounted: open || keepMounted,
    state: open ? "open" : "closing",
  };
}

export interface PopoverOptions {
  /** Open on pointer hover, ignore clicks while hover-opened, and close when cursor leaves. */
  readonly hover?: boolean;
  /** Called right before opening (e.g. syncing menu control state). */
  readonly onOpen?: () => void;
}

export interface PopoverHoverProps {
  readonly onPointerEnter?: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerLeave?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export interface Popover<T extends HTMLElement> {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  /** Put on the element that holds both the trigger and the panel. */
  ref: RefObject<T | null>;
  /** Spread onto the same container element as `ref` when `hover` mode is enabled. */
  hoverProps: PopoverHoverProps;
}

/**
 * Open/closed state for a dropdown/popover that closes on Escape or an outside pointer tap.
 * With `{ hover: true }`, pointer hover opens the menu, clicking the trigger while hovered is a
 * no-op, and moving the cursor out of the trigger + panel closes it (touch taps still toggle).
 */
export function usePopover<T extends HTMLElement = HTMLDivElement>(
  options: PopoverOptions = {},
): Popover<T> {
  const { hover = false, onOpen } = options;
  const [open, setOpenState] = useState(false);
  const ref = useRef<T>(null);
  const hoveredRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const clearTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const setOpen = useCallback(
    (next: boolean) => {
      clearTimer();
      if (!next) hoveredRef.current = false;
      else onOpenRef.current?.();
      setOpenState(next);
    },
    [clearTimer],
  );

  useEffect(() => clearTimer, [clearTimer]);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.type === "keydown") {
        if ((event as KeyboardEvent).key !== "Escape") return;
        setOpen(false);
        return;
      }
      if (event.target !== null && ref.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open, setOpen]);

  const toggle = useCallback(() => {
    if (hover && hoveredRef.current) return;
    setOpenState((prev) => {
      if (!prev) onOpenRef.current?.();
      return !prev;
    });
  }, [hover]);

  const hoverProps: PopoverHoverProps = hover
    ? {
        onPointerEnter: (event) => {
          if (event.pointerType === "touch") return;
          clearTimer();
          hoveredRef.current = true;
          setOpenState((prev) => {
            if (!prev) onOpenRef.current?.();
            return true;
          });
        },
        onPointerLeave: (event) => {
          if (event.pointerType === "touch") return;
          clearTimer();
          closeTimerRef.current = setTimeout(() => {
            closeTimerRef.current = null;
            hoveredRef.current = false;
            setOpenState(false);
          }, HOVER_CLOSE_DELAY_MS);
        },
      }
    : {};

  return { open, setOpen, toggle, ref, hoverProps };
}
