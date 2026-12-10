import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Badge.module.css";

export type BadgeTone = "neutral" | "accent" | "positive" | "negative" | "warn";

export interface BadgeProps {
  tone?: BadgeTone;
  /** A hover note: the reason or the source behind the label. */
  title?: string;
  children: ReactNode;
}

/** A short label (≤ 3 words) in one of five tones. */
export function Badge({ tone = "neutral", title, children }: BadgeProps) {
  return (
    <span className={cx(styles["badge"], styles[tone])} title={title}>
      {children}
    </span>
  );
}
