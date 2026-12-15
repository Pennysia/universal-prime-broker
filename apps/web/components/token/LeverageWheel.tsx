"use client";

/**
 * Interactive SVG leverage wheel: sliding ticks and `Nx` marks glide under a fixed center
 * pointer, fading toward both edges with ghost ticks beyond `1x` and `max`.
 * Supports pointer drag + flick with momentum, wheel/trackpad scrolling, click-to-roll,
 * and keyboard slider navigation using SVG attributes only (zero inline styles).
 */

import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import styles from "./LeverageControl.module.css";
import {
  buildWheelRuler,
  COAST_FRICTION,
  clampLeverage,
  computeDragVelocity,
  DRAG_GAIN,
  type DragSample,
  easeOutCubic,
  isMajorMark,
  KEY_STEP_DELTAS,
  LEVERAGE_MIN,
  PX_PER_STEP,
  ROLL_DURATION_MS,
  SCROLL_GAIN,
  WHEEL_CX,
  WHEEL_H,
  WHEEL_W,
} from "./leverage-math";

export interface LeverageWheelProps {
  readonly value: number;
  readonly max: number;
  readonly onChange: (next: number) => void;
}

interface DragState {
  readonly startX: number;
  readonly startPos: number;
  moved: boolean;
  readonly trail: DragSample[];
}

export function LeverageWheel({ value, max, onChange }: LeverageWheelProps) {
  const top = Math.max(LEVERAGE_MIN, Math.floor(max));
  const boxRef = useRef<HTMLDivElement | null>(null);
  const maxRef = useRef(top);
  maxRef.current = top;

  const { ticks, marks, ghosts } = useMemo(() => buildWheelRuler(top), [top]);
  const [pos, setPosState] = useState(value);
  const posRef = useRef(value);
  const movingRef = useRef(false);
  const sentRef = useRef(value);
  const rafRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragRef = useRef<DragState | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const setPos = (next: number) => {
    posRef.current = next;
    setPosState(next);
  };
  const reducedMotion = () =>
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  const halt = () => {
    if (typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(rafRef.current);
    clearTimeout(timerRef.current);
  };
  const emitStep = (raw: number) => {
    const snapped = clampLeverage(raw, maxRef.current);
    if (snapped === sentRef.current) return;
    sentRef.current = snapped;
    onChangeRef.current(snapped);
  };
  const rollTo = (target: number) => {
    halt();
    const from = posRef.current;
    if (from === target || reducedMotion()) return setPos(target);
    const start = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / ROLL_DURATION_MS);
      setPos(from + (target - from) * easeOutCubic(k));
      if (k < 1) rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    timerRef.current = setTimeout(() => setPos(target), ROLL_DURATION_MS + 60);
  };
  const settle = () => {
    movingRef.current = false;
    const snapped = clampLeverage(posRef.current, maxRef.current);
    emitStep(snapped);
    rollTo(snapped);
  };
  const pxPerStep = () => ((boxRef.current?.clientWidth || WHEEL_W) / WHEEL_W) * PX_PER_STEP;
  const boundPos = (raw: number) => Math.min(maxRef.current, Math.max(LEVERAGE_MIN, raw));

  // biome-ignore lint/correctness/useExhaustiveDependencies: rollTo reads refs; only value updates trigger it.
  useEffect(() => {
    if (!movingRef.current && value !== sentRef.current) rollTo(value);
    sentRef.current = value;
  }, [value]);

  useEffect(
    () => () => {
      if (typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(rafRef.current);
      clearTimeout(timerRef.current);
    },
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: wheel listener operates strictly on refs.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      halt();
      movingRef.current = true;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const next = boundPos(posRef.current + (delta * SCROLL_GAIN) / pxPerStep());
      setPos(next);
      emitStep(next);
      timerRef.current = setTimeout(settle, 140);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const coast = (initialSpeed: number) => {
    let velocity = initialSpeed;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(48, now - prev);
      prev = now;
      velocity *= COAST_FRICTION ** (dt / 16);
      let next = posRef.current + velocity * dt;
      if (next <= LEVERAGE_MIN || next >= maxRef.current) {
        next = boundPos(next);
        velocity = 0;
      }
      setPos(next);
      emitStep(next);
      if (Math.abs(velocity) > 0.0004) rafRef.current = requestAnimationFrame(tick);
      else settle();
    };
    rafRef.current = requestAnimationFrame(tick);
    timerRef.current = setTimeout(() => {
      if (typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(rafRef.current);
      settle();
    }, 1500);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = KEY_STEP_DELTAS[event.key];
    const nextRaw =
      step !== undefined
        ? value + step
        : event.key === "Home"
          ? LEVERAGE_MIN
          : event.key === "End"
            ? top
            : null;
    if (nextRaw === null) return;
    event.preventDefault();
    const clamped = clampLeverage(nextRaw, top);
    if (clamped !== value) onChange(clamped);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {}
    halt();
    movingRef.current = true;
    const p = posRef.current;
    dragRef.current = {
      startX: event.clientX,
      startPos: p,
      moved: false,
      trail: [{ t: performance.now(), p }],
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dx) > 3) drag.moved = true;
    if (!drag.moved) return;
    const next = boundPos(drag.startPos - (dx * DRAG_GAIN) / pxPerStep());
    const now = performance.now();
    drag.trail.push({ t: now, p: next });
    while (drag.trail.length > 2 && now - (drag.trail[0]?.t ?? now) > 90) drag.trail.shift();
    setPos(next);
    emitStep(next);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (!drag.moved) {
      movingRef.current = false;
      const rect = event.currentTarget.getBoundingClientRect();
      const clicked = clampLeverage(
        posRef.current + (event.clientX - rect.left - rect.width / 2) / pxPerStep(),
        top,
      );
      emitStep(clicked);
      rollTo(clicked);
      return;
    }
    const speed = computeDragVelocity(drag.trail);
    if (Math.abs(speed) > 0.001 && !reducedMotion()) coast(speed);
    else settle();
  };

  const xOf = (tick: number) => WHEEL_CX + (tick - pos) * PX_PER_STEP;
  const near = (x: number) => Math.max(0, 1 - Math.abs(x - WHEEL_CX) / WHEEL_CX);
  const arrowPath = `M${WHEEL_CX - 6} ${WHEEL_H} L${WHEEL_CX} ${WHEEL_H - 7} L${WHEEL_CX + 6} ${WHEEL_H} Z`;

  return (
    <div
      ref={boxRef}
      className={styles["wheel"]}
      role="slider"
      tabIndex={0}
      aria-label="Leverage"
      aria-valuemin={LEVERAGE_MIN}
      aria-valuemax={top}
      aria-valuenow={value}
      aria-valuetext={`${Math.round(value)}x`}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
        settle();
      }}
    >
      <svg viewBox={`0 0 ${WHEEL_W} ${WHEEL_H}`} className={styles["wheelSvg"]} aria-hidden="true">
        {marks.map((mark) => {
          const x = xOf(mark);
          const n = near(x);
          if (x < -24 || x > WHEEL_W + 24 || n <= 0.02) return null;
          return (
            <text
              key={mark}
              x={x}
              y={18}
              textAnchor="middle"
              fontSize={11 + 2 * n}
              opacity={0.2 + 0.8 * n}
              className={styles["wheelMark"]}
            >
              {mark}x
            </text>
          );
        })}
        {ghosts.map((t) => {
          const x = xOf(t);
          if (x < -4 || x > WHEEL_W + 4) return null;
          return (
            <line
              key={`g${t}`}
              x1={x}
              x2={x}
              y1={50 - (t % 5 === 0 ? 18 : 10)}
              y2={50}
              opacity={0.22 * near(x)}
              className={styles["wheelTick"]}
            />
          );
        })}
        {ticks.map((t) => {
          const x = xOf(t);
          if (x < -4 || x > WHEEL_W + 4) return null;
          return (
            <line
              key={t}
              x1={x}
              x2={x}
              y1={50 - (isMajorMark(t) ? 18 : 10)}
              y2={50}
              opacity={0.12 + 0.88 * near(x) ** 1.5}
              className={styles["wheelTick"]}
            />
          );
        })}
        <line x1={WHEEL_CX} x2={WHEEL_CX} y1={26} y2={54} className={styles["wheelPointer"]} />
        <path d={arrowPath} className={styles["wheelArrow"]} />
      </svg>
    </div>
  );
}
