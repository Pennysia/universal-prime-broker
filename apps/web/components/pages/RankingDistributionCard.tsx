"use client";

import { cx } from "../../lib/ui/cx";
import styles from "./RankingPage.module.css";
import type { PriceDistribution } from "./ranking-logic";

const CHART_W = 540;
const CHART_H = 216;
const PAD_TOP = 26;
const PAD_BOTTOM = 28;
const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;

/** SVG bar chart + breadth split bar showing 24h price-change distribution for the active category. */
export function RankingDistributionCard({
  distribution,
  categoryLabel,
}: {
  readonly distribution: PriceDistribution;
  readonly categoryLabel: string;
}) {
  const { buckets, upCount, downCount, maxCount } = distribution;
  const totalMoved = upCount + downCount;
  const upWidth = totalMoved > 0 ? Math.round((upCount / totalMoved) * CHART_W) : CHART_W / 2;
  const slotW = CHART_W / buckets.length;
  const barW = Math.min(28, slotW * 0.56);

  return (
    <section className={styles["distCard"]} aria-label="Price change distribution">
      <div className={styles["cardHead"]}>
        <h2 className={styles["cardTitle"]}>Price Change Distribution</h2>
        <span className={styles["topBadge"]}>{categoryLabel} · 24h</span>
      </div>

      <svg
        className={styles["distSvg"]}
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        role="img"
        aria-label={`Price change distribution for ${categoryLabel}: ${upCount} up, ${downCount} down`}
      >
        {[0.25, 0.5, 0.75, 1].map((frac) => {
          const y = PAD_TOP + PLOT_H * (1 - frac);
          return (
            <line key={frac} x1={0} x2={CHART_W} y1={y} y2={y} className={styles["distGridLine"]} />
          );
        })}
        {buckets.map((bucket, idx) => {
          const cxPos = idx * slotW + slotW / 2;
          const h = bucket.count > 0 ? Math.max(6, (bucket.count / maxCount) * PLOT_H) : 3;
          const y = PAD_TOP + PLOT_H - h;
          const barClass =
            bucket.tone === "up"
              ? styles["barUp"]
              : bucket.tone === "down"
                ? styles["barDown"]
                : styles["barFlat"];
          return (
            <g key={`${bucket.tone}-${bucket.label}`}>
              <rect
                x={cxPos - barW / 2}
                y={y}
                width={barW}
                height={h}
                rx={4}
                className={cx(styles["distBar"], barClass)}
              />
              <text x={cxPos} y={y - 7} textAnchor="middle" className={styles["distCount"]}>
                {bucket.count}
              </text>
              <text
                x={cxPos}
                y={CHART_H - 8}
                textAnchor="middle"
                className={styles["distAxisLabel"]}
              >
                {bucket.label}
              </text>
            </g>
          );
        })}
      </svg>

      <div className={styles["breadthWrap"]}>
        <svg className={styles["breadthSvg"]} viewBox={`0 0 ${CHART_W} 8`} aria-hidden="true">
          <rect
            x={0}
            y={0}
            width={Math.max(0, upWidth - 2)}
            height={8}
            rx={4}
            className={styles["barUp"]}
          />
          <rect
            x={Math.min(CHART_W, upWidth + 2)}
            y={0}
            width={Math.max(0, CHART_W - upWidth - 2)}
            height={8}
            rx={4}
            className={styles["barDown"]}
          />
        </svg>
        <div className={styles["breadthFoot"]}>
          <span>Price up: {upCount}</span>
          <span>Price down: {downCount}</span>
        </div>
      </div>
    </section>
  );
}
