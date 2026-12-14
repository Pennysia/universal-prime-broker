"use client";

import { type RefObject, useEffect, useRef } from "react";

const MOBILE_SHEET_MEDIA = "(max-width: 760px)";
const DRAG_ACTIVATE_PX = 6;
const DISMISS_DISTANCE_PX = 88;
const DISMISS_VELOCITY_PX_MS = 0.5;
const MIN_FLICK_DISTANCE_PX = 24;

/** True when a downward swipe crossed the distance threshold or was a crisp downward flick. */
export function shouldDismissSheet(dy: number, velocityPxMs: number): boolean {
  return (
    dy >= DISMISS_DISTANCE_PX ||
    (dy >= MIN_FLICK_DISTANCE_PX && velocityPxMs >= DISMISS_VELOCITY_PX_MS)
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

/**
 * Smooth, flash-free mobile swipe-down-to-close gesture for bottom sheets.
 * Drives `--sheet-drag` and `--sheet-backdrop-opacity` directly on DOM nodes at 60fps
 * with zero React re-renders during drag, and hands off seamlessly to CSS `sheetOut` on dismiss.
 */
export function useSheetDrag(
  backdropRef: RefObject<HTMLDivElement | null>,
  cardRef: RefObject<HTMLDivElement | null>,
  active: boolean,
  onDismiss: () => void,
): void {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!active) return;
    const card = cardRef.current;
    const backdrop = backdropRef.current;
    if (card === null || backdrop === null) return;

    const markSettled = () => {
      card.dataset["settled"] = "true";
      backdrop.dataset["settled"] = "true";
    };

    const onAnimEnd = (e: AnimationEvent) => {
      if (e.target === card) markSettled();
    };
    card.addEventListener("animationend", onAnimEnd);

    let tracking = false;
    let dragging = false;
    let lockedOut = false;
    let startX = 0;
    let startY = 0;
    let lastOffset = 0;
    let lastSampleY = 0;
    let lastSampleT = 0;
    let velocity = 0;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      if (!window.matchMedia(MOBILE_SHEET_MEDIA).matches) return;
      if (isEditableTarget(e.target)) return;
      const touch = e.touches[0];
      if (touch === undefined) return;
      tracking = true;
      dragging = false;
      lockedOut = false;
      startX = touch.clientX;
      startY = touch.clientY;
      lastOffset = 0;
      lastSampleY = touch.clientY;
      lastSampleT = performance.now();
      velocity = 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || lockedOut) return;
      const touch = e.touches[0];
      if (touch === undefined) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!dragging) {
        if (dy < 0 || Math.abs(dx) > Math.abs(dy)) {
          lockedOut = true;
          return;
        }
        if (dy < DRAG_ACTIVATE_PX) return;
        if (card.scrollTop > 0) {
          lockedOut = true;
          return;
        }
        dragging = true;
        markSettled();
        delete card.dataset["snap"];
        delete backdrop.dataset["snap"];
        card.dataset["dragging"] = "true";
        backdrop.dataset["dragging"] = "true";
      }

      if (e.cancelable) e.preventDefault();
      const offset = Math.max(0, dy);
      const h = Math.max(card.offsetHeight, 320);
      const opacity = Math.max(0.2, 1 - (offset / h) * 0.8);
      card.style.setProperty("--sheet-drag", `${offset.toFixed(1)}px`);
      backdrop.style.setProperty("--sheet-backdrop-opacity", opacity.toFixed(3));

      const now = performance.now();
      const dt = now - lastSampleT;
      if (dt >= 8) {
        velocity = (touch.clientY - lastSampleY) / dt;
        lastSampleY = touch.clientY;
        lastSampleT = now;
      }
      lastOffset = offset;
    };

    const finish = (cancelled: boolean) => {
      if (!tracking) return;
      tracking = false;
      if (!dragging) return;
      dragging = false;
      delete card.dataset["dragging"];
      delete backdrop.dataset["dragging"];

      if (!cancelled && shouldDismissSheet(lastOffset, velocity)) {
        // Keep current --sheet-drag / --sheet-backdrop-opacity so sheetOut slides seamlessly from release point.
        dismissRef.current();
        return;
      }

      // Snap smoothly back to rest without re-triggering sheetIn.
      card.dataset["snap"] = "true";
      backdrop.dataset["snap"] = "true";
      card.style.setProperty("--sheet-drag", "0px");
      backdrop.style.setProperty("--sheet-backdrop-opacity", "1");
    };

    const onTouchEnd = () => finish(false);
    const onTouchCancel = () => finish(true);

    card.addEventListener("touchstart", onTouchStart, { passive: true });
    card.addEventListener("touchmove", onTouchMove, { passive: false });
    card.addEventListener("touchend", onTouchEnd, { passive: true });
    card.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      card.removeEventListener("animationend", onAnimEnd);
      card.removeEventListener("touchstart", onTouchStart);
      card.removeEventListener("touchmove", onTouchMove);
      card.removeEventListener("touchend", onTouchEnd);
      card.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [active, backdropRef, cardRef]);
}
