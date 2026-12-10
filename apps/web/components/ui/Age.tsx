import { formatAge } from "@upb/core/format";
import styles from "./Figure.module.css";
import { Unknown } from "./Unknown";

export interface AgeProps {
  /** Age in ms; null when the source gives no time. */
  ms: number | null;
  /** "upper" prints a bound: "≤ 64 s". */
  bound?: "exact" | "upper";
  why: string;
  title?: string;
}

/** An age: "14 s", "≤ 64 s", "3 min". */
export function Age({ ms, bound = "exact", why, title }: AgeProps) {
  if (ms === null || !Number.isFinite(ms)) return <Unknown why={why} />;
  return (
    <span className={styles["figure"]} title={title}>
      {formatAge(ms, bound)}
    </span>
  );
}
