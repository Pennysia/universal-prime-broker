"use client";

import Link from "next/link";
import { useState } from "react";
import { formatCompact, formatUsd, type TokenCategory } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./RankingPulseCard.module.css";
import {
  fillClass,
  fmtSignedPct,
  metaClass,
  ScatterPlot,
  VolumeSharePlot,
} from "./RankingPulsePlots";
import type {
  MomentumScatter,
  OrderFlowSummary,
  ScatterPoint,
  VolumeShareSummary,
} from "./ranking-analytics";

type PulseMode = "scatter" | "volume" | "flow";

function OrderFlowPlot({ summary }: { readonly summary: OrderFlowSummary }) {
  if (summary.rows.length === 0) {
    return (
      <div className={styles["empty"]}>
        No observed 24h buy/sell order-flow data in this category yet.
      </div>
    );
  }
  const rowH = 24;
  const svgH = Math.max(160, summary.rows.length * rowH + 22);
  const trackX = 86;
  const trackW = 350;
  const centerX = trackX + trackW / 2;

  return (
    <svg
      className={styles["svg"]}
      viewBox={`0 0 540 ${svgH}`}
      role="img"
      aria-label="24h buy versus sell order flow pressure"
    >
      <text x={trackX} y={12} className={styles["axisLabel"]}>
        Sell heavy
      </text>
      <text x={centerX} y={12} textAnchor="middle" className={styles["axisLabel"]}>
        50% neutral
      </text>
      <text x={trackX + trackW} y={12} textAnchor="end" className={styles["axisLabel"]}>
        Buy heavy
      </text>
      <line x1={centerX} x2={centerX} y1={18} y2={svgH - 4} className={styles["zeroLine"]} />
      {summary.rows.map((row, idx) => {
        const y = 20 + idx * rowH;
        const delta = row.buySharePct - 50;
        const halfW = (Math.abs(delta) / 50) * (trackW / 2);
        const bx = delta >= 0 ? centerX : centerX - halfW;
        return (
          <a key={row.mint} href={row.href} className={styles["barRow"]}>
            <text x={0} y={y + 14} className={styles["barName"]}>
              {row.symbol}
            </text>
            <rect
              x={trackX}
              y={y + 5}
              width={trackW}
              height={10}
              rx={4}
              className={styles["barTrack"]}
            />
            <rect
              x={bx}
              y={y + 5}
              width={Math.max(3, halfW)}
              height={10}
              rx={3}
              className={fillClass(row.tone)}
            />
            <text x={540} y={y + 14} textAnchor="end" className={metaClass(row.tone)}>
              {Math.round(row.buySharePct)}% buy
            </text>
          </a>
        );
      })}
    </svg>
  );
}

export interface RankingPulseCardProps {
  readonly categoryLabel: string;
  readonly scatter: MomentumScatter;
  readonly volumeShare: VolumeShareSummary;
  readonly orderFlow: OrderFlowSummary;
  readonly onSelectCategory: (cat: TokenCategory) => void;
}

/**
 * Interactive Market Pulse analytics card sitting beside Price Change Distribution on `/ranking`.
 * Lets traders switch between Momentum vs. Volume scatter, Volume Share, and 24h Order Flow.
 */
export function RankingPulseCard({
  categoryLabel,
  scatter,
  volumeShare,
  orderFlow,
  onSelectCategory,
}: RankingPulseCardProps) {
  const [mode, setMode] = useState<PulseMode>("scatter");
  const [hovered, setHovered] = useState<ScatterPoint | null>(null);

  return (
    <section className={styles["card"]} aria-label="Market pulse analytics">
      <div className={styles["head"]}>
        <div className={styles["headText"]}>
          <h2 className={styles["title"]}>Market Pulse</h2>
          <span className={styles["scopePill"]}>{categoryLabel}</span>
        </div>

        <fieldset className={styles["modeGroup"]} aria-label="Chart representation">
          {(
            [
              ["scatter", "Momentum"],
              ["volume", "Volume"],
              ["flow", "Order Flow"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              className={cx(styles["modeBtn"], mode === id && styles["modeBtnActive"])}
              onClick={() => {
                setMode(id);
                setHovered(null);
              }}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>

      {mode === "scatter" ? (
        <ScatterPlot scatter={scatter} hovered={hovered} onHover={setHovered} />
      ) : mode === "volume" ? (
        <VolumeSharePlot summary={volumeShare} onSelectCategory={onSelectCategory} />
      ) : (
        <OrderFlowPlot summary={orderFlow} />
      )}

      <div className={styles["foot"]}>
        {mode === "scatter" ? (
          hovered ? (
            <span className={styles["inspector"]}>
              <span className={styles["inspectorSym"]}>{hovered.symbol}</span>
              <span>{formatUsd(hovered.priceUsd)}</span>
              <span className={hovered.change24hPct >= 0 ? styles["toneUp"] : styles["toneDown"]}>
                {fmtSignedPct(hovered.change24hPct)}
              </span>
              <span>Vol {formatCompact(hovered.volume24hUsd)}</span>
              {hovered.buySharePct !== null ? (
                <span>{Math.round(hovered.buySharePct)}% buy</span>
              ) : null}
              <Link href={hovered.href} className={styles["inspectorLink"]} prefetch={false}>
                Trade
              </Link>
            </span>
          ) : (
            <>
              <span>X: 24h volume (log) · Y: 24h move · Size: market cap</span>
              <span>Hover or click any bubble</span>
            </>
          )
        ) : mode === "volume" ? (
          <>
            <span>Total 24h volume: {formatCompact(volumeShare.totalVolumeUsd)}</span>
            <span>
              {volumeShare.mode === "categories"
                ? "Click any category bar to filter"
                : "Click any token bar to open"}
            </span>
          </>
        ) : (
          <>
            <span>
              Buy-leaning: {orderFlow.buyLeaning} · Sell-leaning: {orderFlow.sellLeaning}
            </span>
            <span>Observed 24h trade flow</span>
          </>
        )}
      </div>
    </section>
  );
}
