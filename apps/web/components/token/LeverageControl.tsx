"use client";

/**
 * Interactive leverage selector (`1x` Spot up to the market's max leverage):
 * - `LeverageButton`: sits beside the Buy/Long | Sell/Short toggle; disabled with "Spot only"
 *   tooltip when no perpetual market exists; becomes a numeric edit input when open.
 * - `LeveragePanel`: quick chips (`1x, 2x, 5x, 10x, 20x`) + pure-SVG draggable ruler slider.
 * Pure digit parsing only (no floating-point string coercion).
 */

import { type PointerEvent, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./LeverageControl.module.css";
import { parsePositiveInt } from "./provider-groups";

export const LEVERAGE_MIN = 1;
const QUICK_STEPS = [1, 2, 5, 10, 20] as const;
const RULER_W = 240;
const RULER_H = 48;
const RULER_PAD = 12;
const RULER_SPAN = RULER_W - RULER_PAD * 2;

export function clampLeverage(value: number, max: number): number {
  const top = Math.max(LEVERAGE_MIN, Math.floor(max));
  return Math.max(LEVERAGE_MIN, Math.min(top, Math.round(value)));
}

export interface LeverageButtonProps {
  readonly value: number;
  readonly max: number;
  readonly open: boolean;
  readonly disabled?: boolean;
  readonly controlsId: string;
  readonly onToggle: () => void;
  readonly onChange: (next: number) => void;
  readonly onClose: () => void;
}

export function LeverageButton({
  value,
  max,
  open,
  disabled = false,
  controlsId,
  onToggle,
  onChange,
  onClose,
}: LeverageButtonProps) {
  const [draft, setDraft] = useState(String(value));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const spotOnly = max <= LEVERAGE_MIN;

  useEffect(() => {
    if (document.activeElement !== inputRef.current) setDraft(String(value));
  }, [value]);

  useEffect(() => {
    if (!open) return;
    setDraft(String(value));
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [open, value]);

  if (!open) {
    return (
      <span className={styles["btnWrap"]}>
        <button
          type="button"
          className={cx(styles["btn"], value > LEVERAGE_MIN && styles["btnActive"])}
          aria-label={spotOnly ? "Leverage 1x (Spot only)" : `Leverage ${value}x`}
          aria-expanded={false}
          aria-controls={controlsId}
          aria-describedby={spotOnly ? `${controlsId}-tip` : undefined}
          disabled={disabled || spotOnly}
          onClick={onToggle}
        >
          {value}x
        </button>
        {spotOnly ? (
          <span id={`${controlsId}-tip`} role="tooltip" className={styles["tip"]}>
            Spot only — no perpetual market listed for this token.
          </span>
        ) : null}
      </span>
    );
  }

  const commit = () => {
    const parsed = parsePositiveInt(draft);
    const clamped = clampLeverage(parsed ?? value, max);
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  return (
    <label className={styles["editWrap"]}>
      <span className={styles["srOnly"]}>Leverage from 1x to {max}x</span>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={styles["editInput"]}
        aria-controls={controlsId}
        value={draft}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
          setDraft(digits);
          const parsed = parsePositiveInt(digits);
          if (parsed !== null) onChange(clampLeverage(parsed, max));
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            commit();
            onClose();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const next = clampLeverage(value + (e.key === "ArrowUp" ? 1 : -1), max);
            setDraft(String(next));
            if (next !== value) onChange(next);
          }
        }}
      />
      <span aria-hidden="true">x</span>
    </label>
  );
}

export interface LeveragePanelProps {
  readonly id: string;
  readonly value: number;
  readonly max: number;
  readonly onChange: (next: number) => void;
  readonly onClose: () => void;
}

export function LeveragePanel({ id, value, max, onChange, onClose }: LeveragePanelProps) {
  const dragging = useRef(false);
  const top = Math.max(LEVERAGE_MIN, Math.floor(max));
  const chips = QUICK_STEPS.filter((step) => step <= top);
  const ticks = Array.from(
    new Set(
      Array.from({ length: Math.min(top, 25) }, (_, idx) => {
        if (top <= 25) return LEVERAGE_MIN + idx;
        return clampLeverage(LEVERAGE_MIN + (idx / 24) * (top - LEVERAGE_MIN), top);
      }),
    ),
  );

  const ratioFor = (lev: number) =>
    top <= LEVERAGE_MIN ? 0 : (lev - LEVERAGE_MIN) / (top - LEVERAGE_MIN);
  const xFor = (lev: number) => Math.round((RULER_PAD + ratioFor(lev) * RULER_SPAN) * 10) / 10;

  const updateFromClientX = (clientX: number, target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * RULER_W;
    const frac = Math.max(0, Math.min(1, (svgX - RULER_PAD) / RULER_SPAN));
    const next = clampLeverage(LEVERAGE_MIN + frac * (top - LEVERAGE_MIN), top);
    if (next !== value) onChange(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic test events may omit pointer capture.
    }
    updateFromClientX(event.clientX, event.currentTarget);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    updateFromClientX(event.clientX, event.currentTarget);
  };

  const handleX = xFor(value);

  return (
    <div id={id} className={styles["panel"]}>
      <div className={styles["panelHead"]}>
        <span>{value === 1 ? "Spot (1x)" : `Perpetual leverage (${value}x)`}</span>
        <span className={styles["panelMax"]}>Max {top}x</span>
      </div>

      <fieldset className={styles["chips"]}>
        <legend className={styles["srOnly"]}>Quick leverage presets</legend>
        {chips.map((step) => (
          <button
            key={step}
            type="button"
            className={cx(styles["chip"], value === step && styles["chipOn"])}
            aria-pressed={value === step}
            onClick={() => onChange(step)}
          >
            {step}x
          </button>
        ))}
      </fieldset>

      <div
        className={styles["ruler"]}
        role="slider"
        tabIndex={0}
        aria-label="Leverage slider"
        aria-valuemin={LEVERAGE_MIN}
        aria-valuemax={top}
        aria-valuenow={value}
        aria-valuetext={`${value}x`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
            return;
          }
          const delta =
            e.key === "ArrowRight" || e.key === "ArrowUp"
              ? 1
              : e.key === "ArrowLeft" || e.key === "ArrowDown"
                ? -1
                : e.key === "Home"
                  ? -(value - LEVERAGE_MIN)
                  : e.key === "End"
                    ? top - value
                    : 0;
          if (delta === 0) return;
          e.preventDefault();
          const next = clampLeverage(value + delta, top);
          if (next !== value) onChange(next);
        }}
      >
        <svg
          viewBox={`0 0 ${RULER_W} ${RULER_H}`}
          className={styles["rulerSvg"]}
          aria-hidden="true"
        >
          <line
            x1={RULER_PAD}
            y1={24}
            x2={RULER_W - RULER_PAD}
            y2={24}
            stroke="var(--border-strong)"
            strokeWidth={3}
            strokeLinecap="round"
          />
          <line
            x1={RULER_PAD}
            y1={24}
            x2={handleX}
            y2={24}
            stroke="var(--primary)"
            strokeWidth={3}
            strokeLinecap="round"
          />
          {ticks.map((t) => {
            const tx = xFor(t);
            const major = t === 1 || t === top || t % 5 === 0;
            return (
              <line
                key={t}
                x1={tx}
                y1={major ? 14 : 18}
                x2={tx}
                y2={30}
                stroke={t <= value ? "var(--primary)" : "var(--border-strong)"}
                strokeWidth={major ? 1.5 : 1}
              />
            );
          })}
          <circle
            cx={handleX}
            cy={24}
            r={6.5}
            fill="var(--primary)"
            stroke="var(--raised)"
            strokeWidth={2}
          />
          <text x={RULER_PAD} y={44} textAnchor="start" className={styles["tickLabel"]}>
            1x
          </text>
          <text x={RULER_W - RULER_PAD} y={44} textAnchor="end" className={styles["tickLabel"]}>
            {top}x
          </text>
        </svg>
      </div>
    </div>
  );
}
