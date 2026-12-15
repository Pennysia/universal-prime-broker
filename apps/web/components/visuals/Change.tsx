/**
 * Percentage change indicator in pill or inline-arrow presentation, colored by direction with
 * accessible screen-reader wording and an honest em dash when missing.
 */

import { cx } from "../../lib/ui/cx";
import styles from "./Change.module.css";

export type ChangeVariant = "pill" | "arrow";

export interface ChangeBadgeProps {
  readonly value: number | null | undefined;
  readonly variant?: ChangeVariant;
  readonly digits?: number;
  readonly period?: string;
  readonly className?: string;
}

export function ChangeBadge({
  value,
  variant = "pill",
  digits = 2,
  period,
  className,
}: ChangeBadgeProps) {
  const after = period ? <span className={styles["period"]}>{period}</span> : null;

  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className={cx(styles[variant], styles["neutral"], className)}>—{after}</span>;
  }

  const size = Math.abs(value);
  const scale = 10 ** digits;
  const isZero = Math.round(size * scale) === 0;

  if (isZero) {
    return (
      <span className={cx(styles[variant], styles["neutral"], className)}>
        {(0).toFixed(digits)}%{after}
      </span>
    );
  }

  const up = value > 0;
  return (
    <span className={cx(styles[variant], styles[up ? "up" : "down"], className)}>
      <span className={styles["glyph"]} aria-hidden="true">
        {up ? "▲" : "▼"}
      </span>
      <span className={styles["srOnly"]}>{up ? "up" : "down"}</span> {size.toFixed(digits)}%{after}
    </span>
  );
}
