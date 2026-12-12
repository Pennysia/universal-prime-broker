"use client";

import { type RefObject, useEffect, useRef } from "react";
import { triggerHaptic } from "../../lib/ui/haptics";

export const SWIPE_MIN_PX = 40;
const SWIPE_RATIO = 1.15;

/** Resolves a gesture delta into next (+1), previous (-1), or ignored (0) slide step. */
export function resolveSwipeDelta(dx: number, dy: number): -1 | 0 | 1 {
  const absX = Math.abs(dx);
  if (absX < SWIPE_MIN_PX || absX <= Math.abs(dy) * SWIPE_RATIO) return 0;
  return dx < 0 ? 1 : -1;
}

/** Attaches passive touch + mouse pointer horizontal swipe detection with accidental-click suppression. */
export function useStageSwipe(
  ref: RefObject<HTMLDivElement | null>,
  onSwipe: (delta: -1 | 1) => void,
) {
  const cbRef = useRef(onSwipe);
  cbRef.current = onSwipe;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ac = new AbortController();
    let pt: { x: number; y: number; lx: number; ly: number; touch: boolean } | null = null;
    let swiped = false;

    const finish = (dx: number, dy: number, fromTouch: boolean) => {
      const d = resolveSwipeDelta(dx, dy);
      if (d !== 0) {
        swiped = true;
        if (fromTouch) triggerHaptic("selection");
        cbRef.current(d);
      }
      pt = null;
    };

    const listener: EventListenerObject = {
      handleEvent(e: Event) {
        const ty = e.type;
        if (ty === "dragstart") {
          e.preventDefault();
          return;
        }
        if (ty === "click") {
          if (!swiped) return;
          swiped = false;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (ty === "touchcancel" || ty === "pointercancel") {
          pt = null;
        } else if (ty === "touchstart") {
          const t = (e as TouchEvent).touches[0];
          swiped = false;
          pt = t ? { x: t.clientX, y: t.clientY, lx: t.clientX, ly: t.clientY, touch: true } : null;
        } else if (ty === "touchmove") {
          const t = (e as TouchEvent).touches[0];
          if (pt?.touch && t) [pt.lx, pt.ly] = [t.clientX, t.clientY];
        } else if (ty === "touchend" && pt?.touch) {
          const t = (e as TouchEvent).changedTouches[0];
          finish((t ? t.clientX : pt.lx) - pt.x, (t ? t.clientY : pt.ly) - pt.y, true);
        } else if (ty === "pointerdown") {
          const p = e as PointerEvent;
          if (p.pointerType === "mouse" && p.button === 0) {
            swiped = false;
            pt = { x: p.clientX, y: p.clientY, lx: p.clientX, ly: p.clientY, touch: false };
          }
        } else if (
          ty === "pointerup" &&
          pt &&
          !pt.touch &&
          (e as PointerEvent).pointerType === "mouse"
        ) {
          finish((e as PointerEvent).clientX - pt.x, (e as PointerEvent).clientY - pt.y, false);
        }
      },
    };

    for (const ev of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
      el.addEventListener(ev, listener, { passive: true, signal: ac.signal });
    }
    for (const ev of ["pointerdown", "pointerup", "pointercancel", "dragstart"]) {
      el.addEventListener(ev, listener, { signal: ac.signal });
    }
    el.addEventListener("click", listener, { capture: true, signal: ac.signal });
    return () => ac.abort();
  }, [ref]);
}
