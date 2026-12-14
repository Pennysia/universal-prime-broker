"use client";

import { useId } from "react";
import { cx } from "../../lib/ui/cx";
import { formatLeverage } from "../token/provider-groups";
import styles from "./Markets.module.css";

export const LEVERAGE_PRESETS = [1.5, 2, 5, 10, 20, 50, 100] as const;

export interface LeverageControlProps {
  readonly value: number;
  readonly onChange: (leverage: number) => void;
  readonly maxLeverage?: number | null;
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
}

function presetsForMax(maxLeverage: number | null | undefined): readonly number[] {
  if (maxLeverage === undefined || maxLeverage === null || !Number.isFinite(maxLeverage)) {
    return [2, 5, 10, 20];
  }
  const top = Math.max(1, Math.round(maxLeverage * 100) / 100);
  const base =
    top <= 10
      ? [1.5, 2, 5, top]
      : top <= 25
        ? [1.5, 2, 5, 10, top]
        : top <= 50
          ? [2, 5, 10, 25, top]
          : [2, 5, 10, 25, 50, 100, top];
  const unique = [...new Set(base.filter((n) => n >= 1 && n <= top))];
  unique.sort((a, b) => a - b);
  return unique.slice(0, 6);
}

export function LeverageControl({
  value,
  onChange,
  maxLeverage,
  disabled = false,
  ariaLabel = "Leverage",
}: LeverageControlProps) {
  const groupName = useId();
  const presets = presetsForMax(maxLeverage);
  const isDisabled = (preset: number): boolean =>
    disabled ||
    (maxLeverage !== undefined &&
      maxLeverage !== null &&
      Number.isFinite(maxLeverage) &&
      preset > maxLeverage);

  return (
    <div role="radiogroup" aria-label={ariaLabel} className={styles["leverageGroup"]}>
      {presets.map((preset) => {
        const active = value === preset;
        const itemDisabled = isDisabled(preset);
        return (
          <label
            key={preset}
            className={cx(
              styles["leverageBtn"],
              active && styles["leverageBtnActive"],
              itemDisabled && styles["leverageBtnDisabled"],
            )}
          >
            <input
              type="radio"
              name={groupName}
              value={preset}
              checked={active}
              disabled={itemDisabled}
              className={styles["srOnly"]}
              onChange={() => onChange(preset)}
            />
            <span>{formatLeverage(preset)}x</span>
          </label>
        );
      })}
    </div>
  );
}
