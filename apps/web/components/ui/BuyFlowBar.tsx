import styles from "./BuyFlowBar.module.css";

export interface BuyFlowBarProps {
  /** Buy-side share percentage (0–100), or `null` when unavailable. */
  readonly pct: number | null;
}

/** Green/red buy-vs-sell flow bar with rounded percentage, shared across all token lists. */
export function BuyFlowBar({ pct }: BuyFlowBarProps) {
  if (pct === null || !Number.isFinite(pct)) {
    return <span className={styles["empty"]}>—</span>;
  }
  const clamped = Math.max(0, Math.min(100, pct));
  const buyRound = Math.round(clamped);
  const sellRound = 100 - buyRound;

  return (
    <span className={styles["wrap"]} title={`${buyRound}% buys / ${sellRound}% sells`}>
      <span className={styles["pct"]}>{buyRound}%</span>
      <svg
        className={styles["svg"]}
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <rect x={0} y={0} width={clamped} height={6} rx={2} className={styles["buyFill"]} />
        <rect
          x={clamped}
          y={0}
          width={100 - clamped}
          height={6}
          rx={2}
          className={styles["sellFill"]}
        />
      </svg>
    </span>
  );
}
