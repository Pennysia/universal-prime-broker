"use client";

/**
 * Trade-box leverage button (`1x` Spot to venue `max` Perps) and in-place draggable/scrollable
 * `LeverageScale` container. Opening the button turns it into an inline numeric input and swaps
 * the amount card for the sliding wheel until closed via click-outside, Enter, or Escape.
 */

import { type RefObject, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./LeverageControl.module.css";
import { LeverageWheel } from "./LeverageWheel";
import { clampLeverage, LEVERAGE_MIN, sanitizeLeverageDraft } from "./leverage-math";
import { parsePositiveDecimal } from "./provider-groups";

export { clampLeverage, LEVERAGE_MIN };

const shown = (value: number): string => String(Math.round(value));

export interface LeverageButtonProps {
  readonly value: number;
  readonly max: number;
  readonly open: boolean;
  readonly disabled?: boolean;
  readonly controlsId: string;
  readonly buttonRef?: RefObject<HTMLElement | null>;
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
  buttonRef,
  onToggle,
  onChange,
  onClose,
}: LeverageButtonProps) {
  const top = Math.max(LEVERAGE_MIN, Math.floor(max));
  const [draft, setDraft] = useState(shown(value));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const spotOnly = top <= LEVERAGE_MIN;

  useEffect(() => {
    if (document.activeElement !== inputRef.current) setDraft(shown(value));
  }, [value]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus & select only when opening.
  useEffect(() => {
    if (!open) return;
    setDraft(shown(value));
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [open]);

  if (!open) {
    return (
      <span className={styles["btnWrap"]}>
        <button
          ref={buttonRef as RefObject<HTMLButtonElement | null> | undefined}
          type="button"
          className={cx(styles["btn"], value > LEVERAGE_MIN && styles["btnActive"])}
          aria-label={spotOnly ? "Leverage 1x (Spot only)" : `Leverage ${shown(value)}x`}
          aria-expanded={false}
          aria-controls={controlsId}
          aria-describedby={spotOnly ? `${controlsId}-tip` : undefined}
          disabled={disabled || spotOnly}
          onClick={onToggle}
        >
          {shown(value)}x
        </button>
        {spotOnly ? (
          <span id={`${controlsId}-tip`} role="tooltip" className={styles["tip"]}>
            No leverage for this token yet: spot only.
          </span>
        ) : null}
      </span>
    );
  }

  const commit = () => {
    const parsed = parsePositiveDecimal(draft);
    const clamped = clampLeverage(parsed ?? value, top);
    setDraft(shown(clamped));
    if (clamped !== value) onChange(clamped);
  };

  return (
    <label
      ref={buttonRef as RefObject<HTMLLabelElement | null> | undefined}
      className={styles["editWrap"]}
    >
      <span className={styles["srOnly"]}>{`Leverage, from 1x to ${top}x`}</span>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="done"
        className={styles["editInput"]}
        aria-controls={controlsId}
        value={draft}
        size={Math.max(2, String(top).length)}
        onChange={(e) => {
          const next = sanitizeLeverageDraft(e.target.value, top);
          setDraft(next);
          const parsed = parsePositiveDecimal(next);
          if (parsed !== null && parsed >= LEVERAGE_MIN) onChange(clampLeverage(parsed, top));
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            commit();
            onClose();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const next = clampLeverage(value + (e.key === "ArrowUp" ? 1 : -1), top);
            setDraft(shown(next));
            if (next !== value) onChange(next);
          }
        }}
      />
      <span aria-hidden="true">x</span>
    </label>
  );
}

export interface LeverageScaleProps {
  readonly id: string;
  readonly value: number;
  readonly max: number;
  readonly buttonRef?: RefObject<HTMLElement | null>;
  readonly onChange: (next: number) => void;
  readonly onClose: () => void;
}

/**
 * Full-width leverage scale standing in for the amount card while open:
 * closes on outside pointerdown or Escape.
 */
export function LeverageScale({
  id,
  value,
  max,
  buttonRef,
  onChange,
  onClose,
}: LeverageScaleProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!boxRef.current?.contains(target) && !buttonRef?.current?.contains(target)) {
        closeRef.current();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeRef.current();
        buttonRef?.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [buttonRef]);

  return (
    <div ref={boxRef} id={id} className={styles["scale"]}>
      <LeverageWheel value={value} max={max} onChange={onChange} />
    </div>
  );
}
