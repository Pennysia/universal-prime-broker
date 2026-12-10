import { formatBps } from "@upb/core/format";
import type { CentiBps } from "@upb/core/model/amount";
import styles from "./Figure.module.css";
import { Unknown } from "./Unknown";

export interface BpsProps {
  /** Hundredths of a basis point; positive = worse for the user. */
  value: CentiBps | null;
  why: string;
  /** "±" before the value: for a band. */
  band?: boolean;
  title?: string;
}

/** "8.7 bps", "4.10 %", "± 15.0 bps". */
export function Bps({ value, why, band = false, title }: BpsProps) {
  if (value === null) return <Unknown why={why} />;
  return (
    <data className={styles["figure"]} value={value.toString()} title={title}>
      {band ? `± ${formatBps(value)}` : formatBps(value)}
    </data>
  );
}
