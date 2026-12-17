"use client";

import {
  type DragEvent,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
  type WheelEvent,
} from "react";

const DESKTOP_SPEED = 36;
const MOBILE_SPEED = 30;
const MOBILE_BP = 760;
const DRAG_PX = 5;
const WHEEL_DELAY = 220;
const FRICTION = 0.92;
const MIN_VEL = 0.03;

/** Wraps any pixel offset seamlessly into `[0, loopWidth)` for bidirectional infinite scrolling. */
export function wrapTickerOffset(offset: number, loopWidth: number): number {
  if (!Number.isFinite(offset) || !Number.isFinite(loopWidth) || loopWidth <= 0) return 0;
  const mod = offset % loopWidth;
  return mod < 0 ? mod + loopWidth : mod;
}

function createTickerState() {
  return {
    anim: null as Animation | null,
    loopW: 0,
    dur: 0,
    offsetPx: 0,
    hovering: false,
    focused: false,
    reducedMotion: false,
    wheelTimer: null as number | null,
    inertiaRaf: 0,
    pointerId: null as number | null,
    locked: "none" as "none" | "x" | "y",
    moved: false,
    startX: 0,
    startY: 0,
    startOffset: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
  };
}
type TickerState = ReturnType<typeof createTickerState>;

function readOffset(s: TickerState): number {
  if (s.anim === null || s.loopW <= 0 || s.dur <= 0) return s.offsetPx;
  const ct = typeof s.anim.currentTime === "number" ? s.anim.currentTime : 0;
  s.offsetPx = wrapTickerOffset((ct / s.dur) * s.loopW, s.loopW);
  return s.offsetPx;
}

function applyOffset(s: TickerState, nextPx: number): void {
  if (s.loopW <= 0 || s.dur <= 0) return;
  s.offsetPx = wrapTickerOffset(nextPx, s.loopW);
  if (s.anim !== null) s.anim.currentTime = (s.offsetPx / s.loopW) * s.dur;
}

function syncPlay(s: TickerState): void {
  if (s.anim === null) return;
  const play =
    !s.reducedMotion &&
    !s.hovering &&
    !s.focused &&
    s.locked !== "x" &&
    s.wheelTimer === null &&
    s.inertiaRaf === 0;
  if (play) {
    if (s.anim.playState !== "running") s.anim.play();
  } else if (s.anim.playState === "running") {
    readOffset(s);
    s.anim.pause();
  }
}

function isPointInside(el: HTMLElement | null, x: number, y: number): boolean {
  if (el === null) return false;
  const r = el.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

function stopInertia(s: TickerState): void {
  if (s.inertiaRaf === 0) return;
  window.cancelAnimationFrame(s.inertiaRaf);
  s.inertiaRaf = 0;
}

/**
 * Drives 60/120fps GPU-composited infinite marquee motion via Web Animations API (`translate3d`)
 * with zero inline styles, zero `scrollLeft` stutter, and natural swipe/drag/wheel scrubbing.
 */
export function useTickerScroll(
  viewportRef: RefObject<HTMLDivElement | null>,
  trackRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  const [dragging, setDragging] = useState(false);
  const stRef = useRef<TickerState>(createTickerState());

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const track = trackRef.current;
    const s = stRef.current;
    if (track === null || typeof track.animate !== "function") return;

    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    s.reducedMotion = mq.matches;

    const measureLoop = () => {
      const first = track.firstElementChild as HTMLElement | null;
      return first !== null && first.offsetWidth > 1 ? first.offsetWidth : track.scrollWidth / 2;
    };

    const build = () => {
      const loopW = measureLoop();
      if (!Number.isFinite(loopW) || loopW <= 1) return;
      const prevOffset = readOffset(s);
      const dur = (loopW / (window.innerWidth <= MOBILE_BP ? MOBILE_SPEED : DESKTOP_SPEED)) * 1000;
      s.anim?.cancel();
      s.loopW = loopW;
      s.dur = dur;
      const anim = track.animate(
        [
          { transform: "translate3d(0, 0, 0)" },
          { transform: `translate3d(-${loopW.toFixed(2)}px, 0, 0)` },
        ],
        { duration: dur, iterations: Number.POSITIVE_INFINITY, easing: "linear" },
      );
      s.offsetPx = wrapTickerOffset(prevOffset, loopW);
      anim.currentTime = (s.offsetPx / loopW) * dur;
      s.anim = anim;
      syncPlay(s);
    };

    build();
    const onMotion = () => {
      s.reducedMotion = mq.matches;
      syncPlay(s);
    };
    mq.addEventListener("change", onMotion);
    window.addEventListener("resize", build);
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (Math.abs(measureLoop() - s.loopW) > 2) build();
          })
        : null;
    ro?.observe(track);

    return () => {
      stopInertia(s);
      if (s.wheelTimer !== null) window.clearTimeout(s.wheelTimer);
      s.wheelTimer = null;
      ro?.disconnect();
      mq.removeEventListener("change", onMotion);
      window.removeEventListener("resize", build);
      s.anim?.cancel();
      s.anim = null;
    };
  }, [enabled, trackRef]);

  const setFlag = (key: "hovering" | "focused", val: boolean) => {
    stRef.current[key] = val;
    syncPlay(stRef.current);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const s = stRef.current;
    stopInertia(s);
    Object.assign(s, {
      pointerId: e.pointerId,
      locked: "none" as const,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocity: 0,
      startOffset: readOffset(s),
    });
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = stRef.current;
    if (s.pointerId !== e.pointerId) return;
    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;
    if (s.locked === "none") {
      if (Math.abs(dx) < DRAG_PX && Math.abs(dy) < DRAG_PX) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        s.locked = "y";
        return;
      }
      s.locked = "x";
      s.moved = true;
      setDragging(true);
      syncPlay(s);
      viewportRef.current?.setPointerCapture(e.pointerId);
    }
    if (s.locked !== "x") return;
    const now = performance.now();
    s.velocity = s.velocity * 0.4 + (-(e.clientX - s.lastX) / Math.max(now - s.lastTime, 1)) * 0.6;
    s.lastX = e.clientX;
    s.lastTime = now;
    applyOffset(s, s.startOffset - dx);
  };

  const finishPointer = (e: PointerEvent<HTMLDivElement>) => {
    const s = stRef.current;
    if (s.pointerId !== e.pointerId) return;
    const wasX = s.locked === "x";
    s.pointerId = null;
    s.locked = "none";
    setDragging(false);
    const vp = viewportRef.current;
    if (vp?.hasPointerCapture(e.pointerId)) vp.releasePointerCapture(e.pointerId);
    if (e.pointerType !== "mouse" || !isPointInside(vp, e.clientX, e.clientY)) s.hovering = false;
    if (wasX) {
      s.focused = false;
      if (document.activeElement instanceof HTMLElement && vp?.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    }
    if (!wasX || performance.now() - s.lastTime >= 80 || Math.abs(s.velocity) <= MIN_VEL) {
      syncPlay(s);
      return;
    }
    let v = Math.max(-2.2, Math.min(2.2, s.velocity));
    let prev = performance.now();
    const glide = (ts: number) => {
      const dt = Math.min(ts - prev, 32);
      prev = ts;
      applyOffset(s, s.offsetPx + v * dt);
      v *= FRICTION ** (dt / 16.67);
      if (Math.abs(v) > MIN_VEL && !s.reducedMotion) {
        s.inertiaRaf = window.requestAnimationFrame(glide);
      } else {
        s.inertiaRaf = 0;
        syncPlay(s);
      }
    };
    s.inertiaRaf = window.requestAnimationFrame(glide);
  };

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || e.deltaX === 0) return;
    const s = stRef.current;
    stopInertia(s);
    const current = readOffset(s);
    if (s.wheelTimer !== null) window.clearTimeout(s.wheelTimer);
    s.wheelTimer = window.setTimeout(() => {
      s.wheelTimer = null;
      syncPlay(s);
    }, WHEEL_DELAY);
    syncPlay(s);
    applyOffset(s, current + e.deltaX);
  };

  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!stRef.current.moved) return;
    stRef.current.moved = false;
    e.preventDefault();
    e.stopPropagation();
  };

  return {
    dragging,
    viewportHandlers: {
      onMouseEnter: () => {
        if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
          setFlag("hovering", true);
        }
      },
      onMouseLeave: () => setFlag("hovering", false),
      onFocus: (e: FocusEvent<HTMLDivElement>) => {
        if (e.target instanceof Element && e.target.matches(":focus-visible"))
          setFlag("focused", true);
      },
      onBlur: () => setFlag("focused", false),
      onPointerDown,
      onPointerMove,
      onPointerUp: finishPointer,
      onPointerCancel: finishPointer,
      onDragStart: (e: DragEvent<HTMLDivElement>) => e.preventDefault(),
      onWheel,
      onClickCapture,
    },
  };
}
