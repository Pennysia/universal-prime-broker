"use client";

import { DASH } from "@upb/core/format";
import { formatCompact } from "../../lib/market/catalog";
import { ChangeBadge } from "../visuals/Change";
import {
  formatDominancePct,
  type MarketIntelligenceWire,
  type SectorWire,
} from "./intelligence-types";
import styles from "./MarketsHub.module.css";

function clampPct(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value));
}

function SectorRow({ sector }: { readonly sector: SectorWire }) {
  return (
    <li className={styles["sectorCard"]}>
      <div className={styles["sectorTop"]}>
        <span className={styles["sectorName"]}>{sector.name}</span>
        <ChangeBadge value={sector.change24hPct} variant="arrow" />
      </div>
      <div className={styles["sectorBottom"]}>
        <span className={styles["sectorLogos"]}>
          {sector.top3Logos.slice(0, 3).map((src) => (
            // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
            <img
              key={src}
              src={src}
              alt=""
              width={18}
              height={18}
              className={styles["sectorLogo"]}
            />
          ))}
        </span>
        <span className={styles["sectorVol"]}>Vol {formatCompact(sector.volume24hUsd)}</span>
        <span className={styles["sectorCap"]}>Cap {formatCompact(sector.marketCapUsd)}</span>
      </div>
    </li>
  );
}

export interface MarketsMacroStripProps {
  readonly intelligence: MarketIntelligenceWire | null;
  readonly loading: boolean;
}

/** Global Crypto Macro, Dominance, SOL Community Sentiment bar, and Crypto Sectors Leaderboard. */
export function MarketsMacroStrip({ intelligence, loading }: MarketsMacroStripProps) {
  const g = intelligence?.global ?? null;
  const defi = intelligence?.defi ?? null;
  const upPct = clampPct(intelligence?.solSentiment?.upPct);
  const downPct = clampPct(intelligence?.solSentiment?.downPct);
  const sectors = intelligence?.sectors ?? [];

  return (
    <>
      <dl className={styles["macroGrid"]} aria-label="Global crypto macro and SOL sentiment">
        <div className={styles["macroCard"]}>
          <dt>Global crypto cap</dt>
          <dd className={styles["macroVal"]}>
            {g !== null ? formatCompact(g.totalMarketCapUsd) : loading ? "…" : DASH}
          </dd>
          <dd className={styles["macroSub"]}>
            {g !== null ? (
              <ChangeBadge value={g.marketCapChange24hPct} variant="arrow" />
            ) : (
              "24h global move"
            )}
          </dd>
        </div>

        <div className={styles["macroCard"]}>
          <dt>Global 24h volume</dt>
          <dd className={styles["macroVal"]}>
            {g !== null ? formatCompact(g.totalVolume24hUsd) : loading ? "…" : DASH}
          </dd>
          <dd className={styles["macroSub"]}>
            {g?.activeCryptocurrencies !== null && g?.activeCryptocurrencies !== undefined
              ? `${g.activeCryptocurrencies.toLocaleString("en-US")} active coins`
              : "Worldwide spot & derivatives"}
          </dd>
        </div>

        <div className={styles["macroCard"]}>
          <dt>DeFi market cap</dt>
          <dd className={styles["macroVal"]}>
            {defi !== null ? formatCompact(defi.defiMarketCapUsd) : loading ? "…" : DASH}
          </dd>
          <dd className={styles["macroSub"]}>
            {defi?.topCoinName
              ? `Lead: ${defi.topCoinName} · ${formatDominancePct(defi.defiDominancePct)} share`
              : "On-chain DeFi protocols"}
          </dd>
        </div>

        <div className={styles["macroCard"]}>
          <dt>Dominance</dt>
          <dd className={styles["macroVal"]}>
            {g !== null ? `BTC ${formatDominancePct(g.btcDominancePct)}` : loading ? "…" : DASH}
          </dd>
          <dd className={styles["macroSub"]}>
            {g !== null
              ? `ETH ${formatDominancePct(g.ethDominancePct)} · SOL ${formatDominancePct(g.solDominancePct)}`
              : "BTC · ETH · SOL"}
          </dd>
        </div>

        <div className={styles["macroCard"]}>
          <dt>SOL sentiment</dt>
          <dd className={styles["macroVal"]}>
            {upPct !== null ? `${upPct.toFixed(1)}% Bullish` : loading ? "…" : DASH}
          </dd>
          <dd className={styles["macroSub"]}>
            {upPct !== null ? (
              <div className={styles["sentimentWrap"]}>
                <svg
                  className={styles["sentimentBar"]}
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`SOL community sentiment: ${upPct.toFixed(1)}% bullish, ${(downPct ?? 100 - upPct).toFixed(1)}% bearish`}
                >
                  <rect x={0} y={0} width={upPct} height={6} className={styles["barUp"]} />
                  <rect
                    x={upPct}
                    y={0}
                    width={Math.max(0, 100 - upPct)}
                    height={6}
                    className={styles["barDown"]}
                  />
                </svg>
                <span className={styles["sentimentMeta"]}>
                  {(downPct ?? 100 - upPct).toFixed(1)}% bearish · CoinGecko
                </span>
              </div>
            ) : (
              "Community votes"
            )}
          </dd>
        </div>
      </dl>

      {sectors.length > 0 ? (
        <section className={styles["section"]} aria-labelledby="sectors-heading">
          <div className={styles["sectionHead"]}>
            <h2 id="sectors-heading">Crypto sectors</h2>
            <span className={styles["sectionHint"]}>
              {sectors.length} categories · 24h performance
            </span>
          </div>
          <ul className={styles["sectorGrid"]}>
            {sectors.map((sector) => (
              <SectorRow key={sector.id} sector={sector} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
