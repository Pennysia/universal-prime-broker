"use client";

/**
 * Interactive venue-driven leverage selector (`1x` Spot up to the highest live venue max):
 * supports fractional leverage (e.g. `1.1x`, `1.25x`, `1.5x`) and high venue caps (`50x`, `100x`, `250x`).
 * Pure digit-by-digit decimal parsing only.
 */

import { type PointerEvent, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./LeverageControl.module.css";
import { buildQuickSteps, clampLeverage, LEVERAGE_MIN, snapSliderLeverage } from "./leverage-math";
import { formatLeverage, parsePositiveDecimal } from "./provider-groups";

export { clampLeverage, LEVERAGE_MIN };

const RULER_W = 240;
const RULER_H = 48;
const RULER_PAD = 12;
const RULER_SPAN = RULER_W - RULER_PAD * 2;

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
  const [draft, setDraft] = useState(formatLeverage(value));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const spotOnly = max <= LEVERAGE_MIN;

  useEffect(() => {
    if (document.activeElement !== inputRef.current) setDraft(formatLeverage(value));
  }, [value]);

  useEffect(() => {
    if (!open) return;
    setDraft(formatLeverage(value));
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [open, value]);

  if (!open) {
    return (
      <span className={styles["btnWrap"]}>
        <button
          type="button"
          className={cx(styles["btn"], value > LEVERAGE_MIN && styles["btnActive"])}
          aria-label={spotOnly ? "Leverage 1x (Spot only)" : `Leverage ${formatLeverage(value)}x`}
          aria-expanded={false}
          aria-controls={controlsId}
          aria-describedby={spotOnly ? `${controlsId}-tip` : undefined}
          disabled={disabled || spotOnly}
          onClick={onToggle}
        >
          {formatLeverage(value)}x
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
    const parsed = parsePositiveDecimal(draft);
    const clamped = clampLeverage(parsed ?? value, max);
    setDraft(formatLeverage(clamped));
    if (clamped !== value) onChange(clamped);
  };

  return (
    <label className={styles["editWrap"]}>
      <span className={styles["srOnly"]}>Leverage from 1x to {formatLeverage(max)}x</span>
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={styles["editInput"]}
        aria-controls={controlsId}
        value={draft}
        onChange={(e) => {
          const clean = e.target.value.replace(/[^0-9.]/g, "").slice(0, 6);
          if (clean !== "" && !/^\d{0,4}(?:\.\d{0,2})?$/.test(clean)) return;
          setDraft(clean);
          const parsed = parsePositiveDecimal(clean);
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
            const step = value < 3 ? 0.25 : value < 10 ? 0.5 : 1;
            const next = clampLeverage(value + (e.key === "ArrowUp" ? step : -step), max);
            setDraft(formatLeverage(next));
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
  const top = Math.max(LEVERAGE_MIN, Math.round(max * 100) / 100);
  const chips = buildQuickSteps(top);
  const ticks = Array.from(
    new Set(
      Array.from({ length: Math.min(Math.floor(top), 25) }, (_, idx) => {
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
    const next = snapSliderLeverage(LEVERAGE_MIN + frac * (top - LEVERAGE_MIN), top);
    if (next !== value) onChange(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {}
    updateFromClientX(event.clientX, event.currentTarget);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) updateFromClientX(event.clientX, event.currentTarget);
  };
  const stopDrag = () => {
    dragging.current = false;
  };
  const handleX = xFor(value);

  return (
    <div id={id} className={styles["panel"]}>
      <div className={styles["panelHead"]}>
        <span>{value === 1 ? "Spot (1x)" : `Perpetual leverage (${formatLeverage(value)}x)`}</span>
        <span className={styles["panelMax"]}>Venue max {formatLeverage(top)}x</span>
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
            {formatLeverage(step)}x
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
        aria-valuetext={`${formatLeverage(value)}x`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
            return;
          }
          const step = value < 3 ? 0.25 : value < 10 ? 0.5 : 1;
          const delta =
            e.key === "ArrowRight" || e.key === "ArrowUp"
              ? step
              : e.key === "ArrowLeft" || e.key === "ArrowDown"
                ? -step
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
            {formatLeverage(top)}x
          </text>
        </svg>
      </div>
    </div>
  );
}
