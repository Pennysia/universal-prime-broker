"use client";

import { usePathname } from "next/navigation";
import { type RefObject, useEffect, useRef, useState } from "react";

export const HEADER_TOP_ZONE_PX = 64;
export const HEADER_HIDE_MIN_Y = 80;
export const HEADER_HIDE_DELTA_PX = 12;
export const HEADER_SHOW_DELTA_PX = 8;

export interface HeaderScrollSample {
  readonly scrollY: number;
  readonly lastY: number;
  readonly accumDelta: number;
  readonly pinned: boolean;
}

export interface HeaderScrollNext {
  readonly hidden: boolean;
  readonly accumDelta: number;
}

/**
 * Pure scroll-direction state transition for the sticky sliding header:
 * hides on deliberate downward scroll past the top zone, reveals on upward scroll,
 * ignores jitter, and always stays visible near the top or when a header menu/input is active.
 */
export function nextHeaderHidden(
  prevHidden: boolean,
  sample: HeaderScrollSample,
): HeaderScrollNext {
  if (sample.pinned || sample.scrollY <= HEADER_TOP_ZONE_PX) {
    return { hidden: false, accumDelta: 0 };
  }
  const dy = sample.scrollY - sample.lastY;
  if (dy === 0) return { hidden: prevHidden, accumDelta: sample.accumDelta };
  const sameDir = (dy > 0 && sample.accumDelta > 0) || (dy < 0 && sample.accumDelta < 0);
  const accumDelta = sameDir ? sample.accumDelta + dy : dy;
  if (accumDelta >= HEADER_HIDE_DELTA_PX && sample.scrollY > HEADER_HIDE_MIN_Y) {
    return { hidden: true, accumDelta: 0 };
  }
  if (accumDelta <= -HEADER_SHOW_DELTA_PX) {
    return { hidden: false, accumDelta: 0 };
  }
  return { hidden: prevHidden, accumDelta };
}

function isHeaderPinned(el: HTMLElement | null): boolean {
  if (el === null) return false;
  if (
    el.querySelector('[aria-expanded="true"], [role="menu"], [role="listbox"], [role="dialog"]') !==
    null
  ) {
    return true;
  }
  const active = document.activeElement;
  return active !== null && active.tagName === "INPUT" && el.contains(active);
}

/** Tracks window scroll direction via rAF-throttled passive listener to slide-hide/reveal header. */
export function useHeaderScroll(headerRef: RefObject<HTMLElement | null>): boolean {
  const pathname = usePathname();
  const [hidden, setHidden] = useState(false);
  const hiddenRef = useRef(false);
  const lastYRef = useRef(0);
  const accumRef = useRef(0);

  useEffect(() => {
    hiddenRef.current = false;
    accumRef.current = 0;
    lastYRef.current = pathname === null ? 0 : window.scrollY;
    setHidden(false);
  }, [pathname]);

  useEffect(() => {
    lastYRef.current = window.scrollY;
    let frame = 0;

    const update = () => {
      frame = 0;
      const scrollY = window.scrollY;
      const next = nextHeaderHidden(hiddenRef.current, {
        scrollY,
        lastY: lastYRef.current,
        accumDelta: accumRef.current,
        pinned: isHeaderPinned(headerRef.current),
      });
      lastYRef.current = scrollY;
      accumRef.current = next.accumDelta;
      if (next.hidden !== hiddenRef.current) {
        hiddenRef.current = next.hidden;
        setHidden(next.hidden);
      }
    };

    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [headerRef]);

  return hidden;
}
