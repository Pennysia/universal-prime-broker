import { cx } from "../../lib/ui/cx";
import styles from "./Skeleton.module.css";

export type SkeletonWidth = "w20" | "w30" | "w40" | "w50" | "w65" | "w80" | "w100";
export type SkeletonHeight = "hXs" | "hSm" | "hMd" | "hLg" | "hXl" | "hChart";
export type SkeletonShape = "rect" | "pill" | "circle" | "card";

export interface SkeletonBlockProps {
  readonly width?: SkeletonWidth;
  readonly height?: SkeletonHeight;
  readonly shape?: SkeletonShape;
  readonly avatar?: "sm" | "md";
  readonly className?: string | undefined;
}

/** Single decorative shimmer bone; uses CSS Modules + design tokens only (zero inline styles). */
export function SkeletonBlock({
  width = "w100",
  height = "hSm",
  shape = "rect",
  avatar,
  className,
}: SkeletonBlockProps) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        styles["bone"],
        avatar === "sm"
          ? cx(styles["circle"], styles["avatarSm"])
          : avatar === "md"
            ? cx(styles["circle"], styles["avatarMd"])
            : cx(
                styles[width],
                styles[height],
                shape === "pill" && styles["pill"],
                shape === "circle" && styles["circle"],
                shape === "card" && styles["cardShape"],
              ),
        className,
      )}
    />
  );
}

export interface SkeletonTableProps {
  readonly rows?: number;
  readonly label: string;
  readonly compact?: boolean;
  readonly className?: string | undefined;
}

const ROW_KEYS = ["r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"] as const;
const CARD_KEYS = ["c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7"] as const;
const STAT_KEYS = ["s0", "s1", "s2", "s3", "s4", "s5"] as const;

/** Shimmering tabular placeholder rows with an accessible screen-reader status announcement. */
export function SkeletonTable({ rows = 5, label, compact = false, className }: SkeletonTableProps) {
  const count = Math.max(1, Math.min(rows, ROW_KEYS.length));
  return (
    <div className={cx(styles["tableWrap"], className)} role="status" aria-busy="true">
      <span className={styles["srOnly"]}>{label}</span>
      {ROW_KEYS.slice(0, count).map((key, idx) => (
        <div key={key} className={cx(styles["tableRow"], compact && styles["tableRowCompact"])}>
          <SkeletonBlock avatar="sm" />
          <SkeletonBlock width={idx % 2 === 0 ? "w80" : "w65"} height="hSm" />
          <SkeletonBlock width="w65" height="hSm" />
          <SkeletonBlock width="w50" height="hSm" />
          <SkeletonBlock width="w65" height="hSm" />
        </div>
      ))}
    </div>
  );
}

export interface SkeletonCardListProps {
  readonly cards?: number;
  readonly label: string;
  readonly className?: string | undefined;
}

/** Shimmering multi-card placeholder grid for news, articles, insights, and benchmark strips. */
export function SkeletonCardList({ cards = 4, label, className }: SkeletonCardListProps) {
  const count = Math.max(1, Math.min(cards, CARD_KEYS.length));
  return (
    <div className={cx(styles["cardList"], className)} role="status" aria-busy="true">
      <span className={styles["srOnly"]}>{label}</span>
      {CARD_KEYS.slice(0, count).map((key) => (
        <div key={key} className={styles["cardBox"]} aria-hidden="true">
          <div className={styles["rowLine"]}>
            <SkeletonBlock avatar="sm" />
            <SkeletonBlock width="w50" height="hSm" />
          </div>
          <SkeletonBlock width="w100" height="hSm" />
          <SkeletonBlock width="w65" height="hXs" />
        </div>
      ))}
    </div>
  );
}

export interface SkeletonStatGridProps {
  readonly count?: number;
  readonly label: string;
  readonly className?: string | undefined;
}

/** Shimmering KPI / summary strip placeholder. */
export function SkeletonStatGrid({ count = 4, label, className }: SkeletonStatGridProps) {
  const clamped = Math.max(1, Math.min(count, STAT_KEYS.length));
  return (
    <div className={cx(styles["statGrid"], className)} role="status" aria-busy="true">
      <span className={styles["srOnly"]}>{label}</span>
      {STAT_KEYS.slice(0, clamped).map((key) => (
        <div key={key} className={styles["statCard"]} aria-hidden="true">
          <SkeletonBlock width="w40" height="hXs" />
          <SkeletonBlock width="w65" height="hMd" />
        </div>
      ))}
    </div>
  );
}
