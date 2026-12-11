"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

export interface Popover<T extends HTMLElement> {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  /** Put on the element that holds both the trigger and the panel. */
  ref: RefObject<T | null>;
}

/** Open/closed state for a small panel that closes on Escape or an outside pointer tap. */
export function usePopover<T extends HTMLElement = HTMLDivElement>(): Popover<T> {
  const [open, setOpen] = useState(false);
  const ref = useRef<T>(null);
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
  }, [open]);
  return { open, setOpen, toggle: () => setOpen((value) => !value), ref };
}
