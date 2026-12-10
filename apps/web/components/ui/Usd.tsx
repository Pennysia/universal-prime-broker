import { formatUsd } from "@upb/core/format";
import type { UsdE18 } from "@upb/core/model/amount";
import styles from "./Figure.module.css";
import { Unknown } from "./Unknown";

export interface UsdProps {
  value: UsdE18 | null;
  why: string;
  /** Show the magnitude: for totals whose label already says the direction. */
  abs?: boolean;
  title?: string;
}

/** US dollars: "$1,234.56", "−$3.10". */
export function Usd({ value, why, abs = false, title }: UsdProps) {
  if (value === null) return <Unknown why={why} />;
  const shown = abs && value < 0n ? (-value as UsdE18) : value;
  return (
    <data className={styles["figure"]} value={shown.toString()} title={title}>
      {formatUsd(shown)}
    </data>
  );
}
