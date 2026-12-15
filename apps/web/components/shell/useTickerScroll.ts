"use client";

import {
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

const DESKTOP_PX_PER_SEC = 34;
const MOBILE_PX_PER_SEC = 28;
const MOBILE_BREAKPOINT_PX = 760;
const RESUME_DELAY_MS = 260;
const DRAG_THRESHOLD_PX = 5;

/** Wraps any scroll offset seamlessly into `[0, loopWidth)` for bidirectional infinite scrolling. */
export function wrapTickerOffset(offset: number, loopWidth: number): number {
  if (!Number.isFinite(offset) || !Number.isFinite(loopWidth) || loopWidth <= 0) return 0;
  const mod = offset % loopWidth;
  return mod < 0 ? mod + loopWidth : mod;
}

/**
 * Drives continuous horizontal marquee motion via `scrollLeft` so touch swipes, trackpad scrolls,
 * and mouse drags slide naturally and resume smoothly from wherever the user leaves the strip.
 */
export function useTickerScroll(
  viewportRef: RefObject<HTMLDivElement | null>,
  trackRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  const [dragging, setDragging] = useState(false);
  const posRef = useRef(0);
  const touchingRef = useRef(false);
  const hoveringRef = useRef(false);
  const focusedRef = useRef(false);
  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartPosRef = useRef(0);
  const resumeAtRef = useRef(0);
  const ownWriteRef = useRef(false);

  const loopWidthOf = (): number => {
    const track = trackRef.current;
    if (track === null) return 0;
    return track.scrollWidth / 2;
  };

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const viewport = viewportRef.current;
    if (viewport === null) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let rafId = 0;
    let lastTs = 0;

    posRef.current = viewport.scrollLeft;

    const step = (ts: number) => {
      rafId = window.requestAnimationFrame(step);
      if (lastTs === 0) {
        lastTs = ts;
        return;
      }
      const dtSec = Math.min((ts - lastTs) / 1000, 0.1);
      lastTs = ts;

      if (
        reducedMotion.matches ||
        document.visibilityState === "hidden" ||
        touchingRef.current ||
        draggingRef.current ||
        hoveringRef.current ||
        focusedRef.current ||
        ts < resumeAtRef.current
      ) {
        return;
      }

      const loopWidth = (trackRef.current?.scrollWidth ?? 0) / 2;
      if (loopWidth <= 1) return;

      const speed =
        window.innerWidth <= MOBILE_BREAKPOINT_PX ? MOBILE_PX_PER_SEC : DESKTOP_PX_PER_SEC;
      const next = wrapTickerOffset(posRef.current + speed * dtSec, loopWidth);
      posRef.current = next;
      ownWriteRef.current = true;
      viewport.scrollLeft = next;
      ownWriteRef.current = false;
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [enabled, viewportRef, trackRef]);

  const onScroll = () => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    if (ownWriteRef.current) return;

    const loopWidth = loopWidthOf();
    const raw = viewport.scrollLeft;
    if (loopWidth > 1 && (raw >= loopWidth || raw < 0)) {
      const wrapped = wrapTickerOffset(raw, loopWidth);
      posRef.current = wrapped;
      ownWriteRef.current = true;
      viewport.scrollLeft = wrapped;
      ownWriteRef.current = false;
    } else {
      posRef.current = raw;
    }

    if (!touchingRef.current && !draggingRef.current) {
      resumeAtRef.current = performance.now() + RESUME_DELAY_MS;
    }
  };

  const onTouchStart = () => {
    touchingRef.current = true;
    const viewport = viewportRef.current;
    if (viewport === null) return;
    const loopWidth = loopWidthOf();
    if (loopWidth > 2 && viewport.scrollLeft <= 2) {
      ownWriteRef.current = true;
      viewport.scrollLeft = loopWidth;
      ownWriteRef.current = false;
    }
    posRef.current = viewport.scrollLeft;
  };

  const onTouchEnd = () => {
    touchingRef.current = false;
    resumeAtRef.current = performance.now() + RESUME_DELAY_MS;
  };

  const onMouseEnter = () => {
    if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
      hoveringRef.current = true;
    }
  };

  const onMouseLeave = () => {
    hoveringRef.current = false;
  };

  const onFocus = () => {
    focusedRef.current = true;
  };

  const onBlur = () => {
    focusedRef.current = false;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const viewport = viewportRef.current;
    if (viewport === null) return;
    draggingRef.current = true;
    movedRef.current = false;
    dragStartXRef.current = e.clientX;
    dragStartPosRef.current = viewport.scrollLeft;
    posRef.current = viewport.scrollLeft;
    setDragging(true);
    viewport.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const viewport = viewportRef.current;
    if (viewport === null) return;
    const dx = e.clientX - dragStartXRef.current;
    if (Math.abs(dx) > DRAG_THRESHOLD_PX) movedRef.current = true;
    const loopWidth = loopWidthOf();
    const target =
      loopWidth > 1
        ? wrapTickerOffset(dragStartPosRef.current - dx, loopWidth)
        : Math.max(0, dragStartPosRef.current - dx);
    posRef.current = target;
    ownWriteRef.current = true;
    viewport.scrollLeft = target;
    ownWriteRef.current = false;
  };

  const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    resumeAtRef.current = performance.now() + RESUME_DELAY_MS;
    const viewport = viewportRef.current;
    if (viewport?.hasPointerCapture(e.pointerId)) {
      viewport.releasePointerCapture(e.pointerId);
    }
  };

  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!movedRef.current) return;
    movedRef.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  return {
    dragging,
    viewportHandlers: {
      onScroll,
      onTouchStart,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
      onMouseEnter,
      onMouseLeave,
      onFocus,
      onBlur,
      onPointerDown,
      onPointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
      onClickCapture,
    },
  };
}
