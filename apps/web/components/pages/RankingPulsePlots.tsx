"use client";

import { formatCompact, type TokenCategory } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./RankingPulseCard.module.css";
import type {
  MomentumScatter,
  PulseTone,
  ScatterPoint,
  VolumeShareSummary,
} from "./ranking-analytics";

const W = 540;
const H = 216;
const PAD_L = 44;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 26;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

export const fillClass = (t: PulseTone) =>
  t === "up" ? styles["fillUp"] : t === "down" ? styles["fillDown"] : styles["fillFlat"];

export const metaClass = (t: PulseTone) =>
  t === "up" ? styles["barMetaUp"] : t === "down" ? styles["barMetaDown"] : styles["barMetaFlat"];

export function fmtSignedPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${Math.abs(v).toFixed(2)}%`;
}

export function ScatterPlot({
  scatter,
  hovered,
  onHover,
}: {
  readonly scatter: MomentumScatter;
  readonly hovered: ScatterPoint | null;
  readonly onHover: (pt: ScatterPoint | null) => void;
}) {
  if (scatter.points.length === 0) {
    return (
      <div className={styles["empty"]}>
        No tokens with observed 24h volume and price change in this category yet.
      </div>
    );
  }
  const medX = PAD_L + scatter.medianX * PLOT_W;

  return (
    <svg
      className={styles["svg"]}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Momentum vs 24h volume scatter plot across ${scatter.points.length} tokens`}
    >
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const y = PAD_T + PLOT_H * f;
        const pct = Math.round(scatter.yCap * (1 - 2 * f));
        const label = pct > 0 ? `+${pct}%` : pct < 0 ? `${pct}%` : "0%";
        return (
          <g key={f}>
            <line
              x1={PAD_L}
              x2={W - PAD_R}
              y1={y}
              y2={y}
              className={f === 0.5 ? styles["zeroLine"] : styles["gridLine"]}
            />
            <text x={PAD_L - 6} y={y + 3.5} textAnchor="end" className={styles["axisLabel"]}>
              {label}
            </text>
          </g>
        );
      })}
      <line x1={medX} x2={medX} y1={PAD_T} y2={PAD_T + PLOT_H} className={styles["zeroLine"]} />

      <text x={W - PAD_R - 2} y={PAD_T + 11} textAnchor="end" className={styles["quadLabel"]}>
        High-vol gainers
      </text>
      <text x={PAD_L + 4} y={PAD_T + 11} className={styles["quadLabel"]}>
        Emerging movers
      </text>
      <text
        x={W - PAD_R - 2}
        y={PAD_T + PLOT_H - 5}
        textAnchor="end"
        className={styles["quadLabel"]}
      >
        Heavy selloff
      </text>
      <text x={PAD_L + 4} y={PAD_T + PLOT_H - 5} className={styles["quadLabel"]}>
        Quiet pullbacks
      </text>

      {scatter.xTicks.map((tick) => (
        <text
          key={tick.label}
          x={PAD_L + tick.x * PLOT_W}
          y={H - 6}
          textAnchor="middle"
          className={styles["axisLabel"]}
        >
          {tick.label}
        </text>
      ))}

      {scatter.points.map((pt) => {
        const px = PAD_L + pt.x * PLOT_W;
        const py = PAD_T + pt.y * PLOT_H;
        const isActive = hovered?.mint === pt.mint;
        const labelAnchor = pt.x > 0.78 ? "end" : "start";
        const labelDx = pt.x > 0.78 ? -(pt.r + 4) : pt.r + 4;
        return (
          <a
            key={pt.mint}
            href={pt.href}
            className={cx(styles["dotGroup"], isActive && styles["dotActive"])}
            aria-label={`${pt.symbol}: ${fmtSignedPct(pt.change24hPct)}, volume ${formatCompact(pt.volume24hUsd)}`}
            onMouseEnter={() => onHover(pt)}
            onMouseLeave={() => onHover(null)}
            onFocus={() => onHover(pt)}
            onBlur={() => onHover(null)}
          >
            {isActive ? (
              <circle cx={px} cy={py} r={pt.r + 3} className={styles["dotRing"]} />
            ) : null}
            <circle cx={px} cy={py} r={pt.r} className={cx(styles["dot"], fillClass(pt.tone))} />
            {pt.labeled || isActive ? (
              <text
                x={px + labelDx}
                y={py + 3.5}
                textAnchor={labelAnchor}
                className={styles["dotLabel"]}
              >
                {pt.symbol}
              </text>
            ) : null}
          </a>
        );
      })}
      <line x1={PAD_L} x2={PAD_L} y1={PAD_T} y2={PAD_T + PLOT_H} className={styles["gridLine"]} />
    </svg>
  );
}

export function VolumeSharePlot({
  summary,
  onSelectCategory,
}: {
  readonly summary: VolumeShareSummary;
  readonly onSelectCategory: (cat: TokenCategory) => void;
}) {
  if (summary.rows.length === 0) {
    return <div className={styles["empty"]}>No observed 24h volume data in this category yet.</div>;
  }
  const rowH = 26;
  const svgH = Math.max(160, summary.rows.length * rowH + 8);
  const barX = 104;
  const barMaxW = 276;
  const volX = barX + barMaxW + 10;
  const maxShare = Math.max(1, ...summary.rows.map((r) => r.sharePct));

  return (
    <svg
      className={styles["svg"]}
      viewBox={`0 0 ${W} ${svgH}`}
      role="img"
      aria-label={
        summary.mode === "categories"
          ? "24h volume share by category"
          : "24h volume concentration by token"
      }
    >
      {summary.rows.map((row, idx) => {
        const y = idx * rowH + 4;
        const barW = Math.max(4, (row.sharePct / maxShare) * barMaxW);
        const inner = (
          <>
            <text x={0} y={y + 14} className={styles["barName"]}>
              {row.label}
            </text>
            <rect
              x={barX}
              y={y + 5}
              width={barMaxW}
              height={11}
              rx={4}
              className={styles["barTrack"]}
            />
            <rect
              x={barX}
              y={y + 5}
              width={barW}
              height={11}
              rx={4}
              className={fillClass(row.tone)}
            />
            <text x={volX} y={y + 14} className={styles["barVal"]}>
              {formatCompact(row.volume24hUsd)} · {row.sharePct.toFixed(0)}%
            </text>
            <text x={W} y={y + 14} textAnchor="end" className={metaClass(row.tone)}>
              {fmtSignedPct(row.change24hPct)}
            </text>
          </>
        );
        if (row.href) {
          return (
            <a key={row.id} href={row.href} className={styles["barRow"]}>
              {inner}
            </a>
          );
        }
        if (row.categoryId) {
          const catId = row.categoryId;
          return (
            <a
              key={row.id}
              href={`/explore?tab=rankings&cat=${catId}`}
              className={styles["barRow"]}
              aria-label={`Filter rankings to ${row.label}`}
              onClick={(e) => {
                e.preventDefault();
                onSelectCategory(catId);
              }}
            >
              {inner}
            </a>
          );
        }
        return (
          <g key={row.id} className={styles["barRowStatic"]}>
            {inner}
          </g>
        );
      })}
    </svg>
  );
}
