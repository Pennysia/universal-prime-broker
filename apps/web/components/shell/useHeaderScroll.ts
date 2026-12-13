"use client";

import { usePathname } from "next/navigation";
import { type RefObject, useEffect, useRef, useState } from "react";

export const HEADER_MOBILE_MEDIA = "(max-width: 1024px)";
export const STATS_SHOW_Y = 4;
export const STATS_HIDE_Y = 48;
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

/** Tracks mobile/tablet (<= 1024px) scroll direction via rAF-throttled listener to slide-hide/reveal bars. */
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
    const mq =
      typeof window.matchMedia === "function" ? window.matchMedia(HEADER_MOBILE_MEDIA) : null;
    let isMobile = mq?.matches ?? false;
    lastYRef.current = window.scrollY;
    let frame = 0;

    const resetVisible = () => {
      accumRef.current = 0;
      lastYRef.current = window.scrollY;
      if (hiddenRef.current) {
        hiddenRef.current = false;
        setHidden(false);
      }
    };

    if (!isMobile) resetVisible();

    const update = () => {
      frame = 0;
      if (!isMobile) {
        resetVisible();
        return;
      }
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
      if (!isMobile) return;
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };

    const onMediaChange = (event: MediaQueryListEvent) => {
      isMobile = event.matches;
      if (!isMobile) resetVisible();
      else lastYRef.current = window.scrollY;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    mq?.addEventListener("change", onMediaChange);
    return () => {
      window.removeEventListener("scroll", onScroll);
      mq?.removeEventListener("change", onMediaChange);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [headerRef]);

  return hidden;
}

/**
 * Pure hysteresis transition for the top navbar stats bar:
 * - Visible at the top; hides once scrolled past STATS_HIDE_Y (larger than the 38px bar height so
 *   collapsing the sticky row can never bounce scrollY back into the show zone).
 * - Once hidden, stays hidden while scrolling down or up mid-page and only re-opens when
 *   returned to the very top (scrollY <= STATS_SHOW_Y).
 */
export function nextStatsVisible(prevVisible: boolean, scrollY: number): boolean {
  if (scrollY <= STATS_SHOW_Y) return true;
  if (scrollY >= STATS_HIDE_Y) return false;
  return prevVisible;
}

/** Tracks whether the top navbar stats bar should be visible, with hysteresis against jitter. */
export function useAtPageTop(): boolean {
  const pathname = usePathname();
  const [visible, setVisible] = useState(true);
  const visibleRef = useRef(true);

  useEffect(() => {
    const scrollY = pathname === null ? 0 : window.scrollY;
    const next = scrollY <= STATS_SHOW_Y;
    visibleRef.current = next;
    setVisible(next);
  }, [pathname]);

  useEffect(() => {
    let frame = 0;
    const sync = () => {
      frame = 0;
      const next = nextStatsVisible(visibleRef.current, window.scrollY);
      if (next !== visibleRef.current) {
        visibleRef.current = next;
        setVisible(next);
      }
    };
    sync();
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(sync);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  return visible;
}
