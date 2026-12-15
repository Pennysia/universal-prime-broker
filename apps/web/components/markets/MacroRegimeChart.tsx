"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { ChangeBadge } from "../visuals/Change";
import { formatDominancePct } from "./intelligence-types";
import styles from "./MacroRegime.module.css";
import {
  buildDualSeriesGeometry,
  type FearGreedRegime,
  fearGreedRegimeLabel,
  type MacroRegimeWire,
  macroReasonMessage,
} from "./macro-regime-types";

const SUBMARKET_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface MacroRegimeChartProps {
  readonly regime: MacroRegimeWire | null;
  readonly loading: boolean;
}

function regimeToneClass(regime: FearGreedRegime | null): string {
  if (regime === "extreme_fear" || regime === "fear") return styles["regimeFear"] ?? "";
  if (regime === "greed" || regime === "extreme_greed") return styles["regimeGreed"] ?? "";
  return styles["regimeNeutral"] ?? "";
}

/**
 * Pure SVG dual-series 30d Macro Cycle Regime chart (Global Market Cap + Fear & Greed cycle zones)
 * plus DeFi pulse (`tradingVolume24hUsd`, `topCoinName`) and `trending.categories` pills.
 */
export function MacroRegimeChart({ regime, loading }: MacroRegimeChartProps) {
  const mcapPoints = regime?.marketCap.points ?? [];
  const fgPoints = regime?.fearGreed.points ?? [];
  const hasMcap = mcapPoints.length >= 2;
  const hasFg = fgPoints.length >= 2;
  const hasSeries = hasMcap || hasFg;

  const geom = buildDualSeriesGeometry(mcapPoints, fgPoints);
  const plotW = geom.plotRight - geom.plotLeft;
  const plotH = geom.plotBottom - geom.plotTop;
  const yFg = (v: number) => geom.plotBottom - (v / 100) * plotH;

  const latestFg = regime?.fearGreed.latest ?? null;
  const fgRegime = regime?.fearGreed.regime ?? null;
  const latestMcap = mcapPoints.at(-1)?.value ?? null;
  const defi = regime?.defi ?? null;
  const trendingCats = regime?.trendingCategories ?? [];
  const primaryReason = regime?.marketCap.reason ?? regime?.fearGreed.reason ?? null;

  return (
    <section className={styles["card"]} aria-labelledby="macro-regime-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="macro-regime-heading" className={styles["title"]}>
            Macro cycle regime (30d)
          </h2>
          <span className={styles["hint"]}>Global market cap &amp; Fear &amp; Greed zones</span>
        </div>

        <div className={styles["pillRow"]}>
          {latestFg !== null ? (
            <span className={cx(styles["regimePill"], regimeToneClass(fgRegime))}>
              F&amp;G {Math.round(latestFg.value)} · {fearGreedRegimeLabel(fgRegime)}
            </span>
          ) : null}
          {latestMcap !== null ? (
            <span className={styles["regimePill"]}>Cap {formatCompact(latestMcap)}</span>
          ) : null}
          {regime?.marketCap.change30dPct !== null &&
          regime?.marketCap.change30dPct !== undefined ? (
            <ChangeBadge value={regime.marketCap.change30dPct} variant="arrow" />
          ) : null}
        </div>
      </div>

      {loading && regime === null ? (
        <p className={styles["tierNotice"]} role="status">
          Loading 30-day macro cycle regime…
        </p>
      ) : hasSeries ? (
        <>
          <div className={styles["chartWrap"]}>
            <svg
              className={styles["chartSvg"]}
              viewBox={`0 0 ${geom.viewWidth} ${geom.viewHeight}`}
              role="img"
              aria-label="30-day Global Crypto Market Cap and Fear and Greed Index cycle zones"
            >
              {/* Fear & Greed cycle zone bands (75-100, 55-75, 45-55, 25-45, 0-25) */}
              <rect
                x={geom.plotLeft}
                y={yFg(100)}
                width={plotW}
                height={yFg(75) - yFg(100)}
                className={styles["zoneExtremeGreed"]}
              />
              <rect
                x={geom.plotLeft}
                y={yFg(75)}
                width={plotW}
                height={yFg(55) - yFg(75)}
                className={styles["zoneGreed"]}
              />
              <rect
                x={geom.plotLeft}
                y={yFg(55)}
                width={plotW}
                height={yFg(45) - yFg(55)}
                className={styles["zoneNeutral"]}
              />
              <rect
                x={geom.plotLeft}
                y={yFg(45)}
                width={plotW}
                height={yFg(25) - yFg(45)}
                className={styles["zoneFear"]}
              />
              <rect
                x={geom.plotLeft}
                y={yFg(25)}
                width={plotW}
                height={yFg(0) - yFg(25)}
                className={styles["zoneExtremeFear"]}
              />

              {[25, 50, 75].map((tick) => {
                const y = yFg(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={geom.plotLeft}
                      y1={y}
                      x2={geom.plotRight}
                      y2={y}
                      className={styles["gridLine"]}
                    />
                    <text x={geom.plotRight + 6} y={y + 3} className={styles["axisLabel"]}>
                      {tick}
                    </text>
                  </g>
                );
              })}

              {geom.mcapMax !== null && geom.mcapMin !== null ? (
                <>
                  <text
                    x={geom.plotLeft - 6}
                    y={geom.plotTop + 6}
                    textAnchor="end"
                    className={styles["axisLabel"]}
                  >
                    {formatCompact(geom.mcapMax)}
                  </text>
                  <text
                    x={geom.plotLeft - 6}
                    y={geom.plotBottom}
                    textAnchor="end"
                    className={styles["axisLabel"]}
                  >
                    {formatCompact(geom.mcapMin)}
                  </text>
                </>
              ) : null}

              <text x={geom.plotLeft} y={geom.viewHeight - 4} className={styles["axisLabel"]}>
                30d ago
              </text>
              <text
                x={geom.plotRight}
                y={geom.viewHeight - 4}
                textAnchor="end"
                className={styles["axisLabel"]}
              >
                Today
              </text>

              {geom.mcapAreaPath !== null ? (
                <path d={geom.mcapAreaPath} className={styles["mcapArea"]} />
              ) : null}
              {geom.mcapLinePath !== null ? (
                <path d={geom.mcapLinePath} className={styles["mcapLine"]} />
              ) : null}
              {geom.fgLinePath !== null ? (
                <path d={geom.fgLinePath} className={styles["fgLine"]} />
              ) : null}
              {geom.mcapLatestDot !== null ? (
                <circle
                  cx={geom.mcapLatestDot.x}
                  cy={geom.mcapLatestDot.y}
                  r={3}
                  className={styles["mcapDot"]}
                />
              ) : null}
              {geom.fgLatestDot !== null ? (
                <circle
                  cx={geom.fgLatestDot.x}
                  cy={geom.fgLatestDot.y}
                  r={3}
                  className={styles["fgDot"]}
                />
              ) : null}
            </svg>
          </div>

          <div className={styles["legendRow"]}>
            <div className={styles["legendItems"]}>
              {hasMcap ? (
                <span className={styles["legendItem"]}>
                  <span className={styles["swatchMcap"]} aria-hidden="true" />
                  Global market cap (left axis)
                </span>
              ) : null}
              {hasFg ? (
                <span className={styles["legendItem"]}>
                  <span className={styles["swatchFg"]} aria-hidden="true" />
                  Fear &amp; Greed 0–100 (right axis)
                </span>
              ) : null}
            </div>
            <span className={styles["hint"]}>
              Zones: Fear ≤44 · Neutral · Greed ≥56 · CoinGecko
            </span>
          </div>
        </>
      ) : (
        <p className={styles["tierNotice"]}>
          {macroReasonMessage(primaryReason, "30-day Macro Cycle & Fear & Greed series")}
        </p>
      )}

      {defi !== null || trendingCats.length > 0 ? (
        <div className={styles["metaStrip"]}>
          <dl className={styles["defiFacts"]} aria-label="DeFi pulse">
            <div className={styles["defiFact"]}>
              <dt>DeFi 24h Vol</dt>
              <dd>{formatCompact(defi?.tradingVolume24hUsd)}</dd>
            </div>
            <div className={styles["defiFact"]}>
              <dt>Top DeFi</dt>
              <dd>{defi?.topCoinName ?? DASH}</dd>
            </div>
            <div className={styles["defiFact"]}>
              <dt>DeFi Share</dt>
              <dd>{formatDominancePct(defi?.defiDominancePct)}</dd>
            </div>
          </dl>

          {trendingCats.length > 0 ? (
            <ul className={styles["trendingCats"]} aria-label="Trending crypto categories">
              {trendingCats.slice(0, 6).map((cat) => {
                const href = SUBMARKET_SLUG_RE.test(cat.id)
                  ? `/markets?scope=global&submarket=${encodeURIComponent(cat.id)}`
                  : "/explore?tab=bundles";
                return (
                  <li key={cat.id}>
                    <Link href={href} className={styles["catPill"]}>
                      <span>{cat.name}</span>
                      <ChangeBadge value={cat.change24hPct} variant="arrow" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
