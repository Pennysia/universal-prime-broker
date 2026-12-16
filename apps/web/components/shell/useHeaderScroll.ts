"use client";

import { usePathname } from "next/navigation";
import { type RefObject, useEffect, useRef, useState } from "react";

export const HEADER_MOBILE_MEDIA = "(max-width: 1024px)";
export const HEADER_SUPPRESS_EVENT = "upb:header-suppress";
const HEADER_REVEAL_EVENT = "upb:open-search";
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
  /** True while a page-level sticky control bar takes over as the top bar; keeps header hidden even on upward scroll. */
  readonly suppressed?: boolean;
}

export interface HeaderScrollNext {
  readonly hidden: boolean;
  readonly accumDelta: number;
}

export interface HeaderScrollOptions {
  /** Restrict scroll-hide to tablet/mobile viewports (<= 1024px), used by the bottom footer nav. */
  readonly mobileOnly?: boolean;
  /** Keep hidden whenever a sticky page toolbar suppresses the top header. */
  readonly respectSuppress?: boolean;
}

/** True when a sticky page bar (e.g. `/explore` toolbar) is actively replacing the top navbar. */
export function isHeaderSuppressed(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset["headerSuppressed"] === "true";
}

/** Signals the global topbar to stay hidden while a page-level sticky toolbar is pinned. */
export function setHeaderSuppressed(suppressed: boolean): void {
  if (typeof document === "undefined") return;
  const prev = document.documentElement.dataset["headerSuppressed"] === "true";
  if (prev === suppressed) return;
  if (suppressed) {
    document.documentElement.dataset["headerSuppressed"] = "true";
  } else {
    delete document.documentElement.dataset["headerSuppressed"];
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(HEADER_SUPPRESS_EVENT));
  }
}

/**
 * Pure scroll-direction state transition for the sticky sliding header:
 * hides on deliberate downward scroll past the stats ticker, reveals on upward scroll,
 * stays hidden while a page-level sticky bar suppresses it, ignores jitter, and always stays
 * visible near the top or when a header menu/input is active.
 */
export function nextHeaderHidden(
  prevHidden: boolean,
  sample: HeaderScrollSample,
): HeaderScrollNext {
  if (sample.suppressed === true) {
    return { hidden: true, accumDelta: 0 };
  }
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

/** Tracks scroll direction via rAF-throttled listener to slide-hide/reveal navigation bars. */
export function useHeaderScroll(
  headerRef: RefObject<HTMLElement | null>,
  options: HeaderScrollOptions = {},
): boolean {
  const { mobileOnly = false, respectSuppress = true } = options;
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
      mobileOnly && typeof window.matchMedia === "function"
        ? window.matchMedia(HEADER_MOBILE_MEDIA)
        : null;
    let active = mobileOnly ? (mq?.matches ?? false) : true;
    lastYRef.current = window.scrollY;
    let frame = 0;

    const applyHidden = (nextHidden: boolean) => {
      if (nextHidden !== hiddenRef.current) {
        hiddenRef.current = nextHidden;
        setHidden(nextHidden);
      }
    };

    const resetVisible = () => {
      accumRef.current = 0;
      lastYRef.current = window.scrollY;
      applyHidden(false);
    };

    if (!active) resetVisible();

    const update = () => {
      frame = 0;
      if (!active) {
        resetVisible();
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) {
        lastYRef.current = window.scrollY;
        accumRef.current = 0;
        return;
      }
      const scrollY = window.scrollY;
      const suppressed = respectSuppress && isHeaderSuppressed();
      const next = nextHeaderHidden(hiddenRef.current, {
        scrollY,
        lastY: lastYRef.current,
        accumDelta: accumRef.current,
        pinned: isHeaderPinned(headerRef.current),
        suppressed,
      });
      lastYRef.current = scrollY;
      accumRef.current = next.accumDelta;
      applyHidden(next.hidden);
    };

    const onScroll = () => {
      if (!active) return;
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };

    const onSuppressChange = () => {
      if (!active || !respectSuppress) return;
      const suppressed = isHeaderSuppressed();
      lastYRef.current = window.scrollY;
      accumRef.current = 0;
      applyHidden(suppressed);
    };

    const onMediaChange = (event: MediaQueryListEvent) => {
      active = event.matches;
      if (!active) resetVisible();
      else lastYRef.current = window.scrollY;
    };

    const onReveal = () => {
      resetVisible();
    };

    const vv = window.visualViewport ?? null;
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener(HEADER_REVEAL_EVENT, onReveal);
    vv?.addEventListener("resize", onScroll);
    vv?.addEventListener("scroll", onScroll);
    if (respectSuppress) window.addEventListener(HEADER_SUPPRESS_EVENT, onSuppressChange);
    mq?.addEventListener("change", onMediaChange);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener(HEADER_REVEAL_EVENT, onReveal);
      vv?.removeEventListener("resize", onScroll);
      vv?.removeEventListener("scroll", onScroll);
      if (respectSuppress) window.removeEventListener(HEADER_SUPPRESS_EVENT, onSuppressChange);
      mq?.removeEventListener("change", onMediaChange);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [headerRef, mobileOnly, respectSuppress]);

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
    const vv = window.visualViewport ?? null;
    window.addEventListener("scroll", onScroll, { passive: true });
    vv?.addEventListener("resize", onScroll);
    vv?.addEventListener("scroll", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      vv?.removeEventListener("resize", onScroll);
      vv?.removeEventListener("scroll", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  return visible;
}
