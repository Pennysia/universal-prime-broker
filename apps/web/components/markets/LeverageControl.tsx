"use client";

import { useId } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Markets.module.css";

export const LEVERAGE_PRESETS = [2, 5, 10, 20] as const;

export interface LeverageControlProps {
  readonly value: number;
  readonly onChange: (leverage: number) => void;
  readonly maxLeverage?: number | null;
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
}

export function LeverageControl({
  value,
  onChange,
  maxLeverage,
  disabled = false,
  ariaLabel = "Leverage",
}: LeverageControlProps) {
  const groupName = useId();
  const isDisabled = (preset: number): boolean =>
    disabled ||
    (maxLeverage !== undefined &&
      maxLeverage !== null &&
      Number.isFinite(maxLeverage) &&
      preset > maxLeverage);

  return (
    <div role="radiogroup" aria-label={ariaLabel} className={styles["leverageGroup"]}>
      {LEVERAGE_PRESETS.map((preset) => {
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
            <span>{preset}x</span>
          </label>
        );
      })}
    </div>
  );
}
