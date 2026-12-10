import { formatAmount, formatScaled } from "@upb/core/format";
import styles from "./Figure.module.css";
import { Unknown } from "./Unknown";

export interface AmountProps {
  /** Smallest units; stays a bigint until format. */
  raw: bigint | null;
  /** The mint's decimals; null when unknown (then the amount is unknown too). */
  decimals: number | null;
  symbol?: string | null;
  /** Why the amount is unknown, shown on hover over "—". */
  why: string;
  /** Hover note on a known amount, e.g. its source. */
  title?: string;
  /** Every digit (for ladders, where the 7th significant digit is the difference). */
  exact?: boolean;
}

/** Enough significant digits for any u64 at any decimals (20 + 18). */
const ALL_DIGITS = 40;

/** A token amount in whole tokens: "1,234.56 USDC". */
export function Amount({ raw, decimals, symbol = null, why, title, exact = false }: AmountProps) {
  if (raw === null || decimals === null) return <Unknown why={why} />;
  return (
    <data className={styles["figure"]} value={raw.toString()} title={title}>
      {exact ? formatScaled(raw, decimals, ALL_DIGITS) : formatAmount(raw, decimals)}
      {symbol !== null ? <span className={styles["unit"]}>{symbol}</span> : null}
    </data>
  );
}
