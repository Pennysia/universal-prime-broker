"use client";

import type { MetaView } from "@upb/core/contract/meta";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  marketPulse,
} from "../../lib/market/catalog";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import type { LaunchpadToken } from "../markets/types";
import { ChangeBadge } from "../visuals/Change";
import styles from "./ExplorePage.module.css";

export interface ExplorePlatformStats {
  readonly totalMarketCap: number | null;
  readonly weightedChange24h: number | null;
  readonly totalVolume24h: number | null;
  readonly totalLiquidity: number | null;
  readonly totalHolders: number | null;
  readonly upCount: number;
  readonly downCount: number;
  readonly verifiedCount: number;
  readonly newPoolsCount: number;
  readonly activeSpotProviders: number | null;
  readonly totalSpotProviders: number;
}

function sumObserved(values: readonly (number | null)[]): number | null {
  let acc = 0;
  let count = 0;
  for (const v of values) {
    if (v !== null && Number.isFinite(v) && v > 0) {
      acc += v;
      count += 1;
    }
  }
  return count > 0 ? acc : null;
}

/** Pure aggregator computing live Explore page platform & token stats without synthesizing missing values. */
export function computeExplorePlatformStats(
  tokens: readonly EnrichedToken[],
  newTokens: readonly LaunchpadToken[],
  meta: MetaView | null,
): ExplorePlatformStats {
  const pulse = marketPulse(tokens);
  const totalLiquidity = sumObserved(tokens.map((t) => t.liquidityUsd));
  const totalHolders = sumObserved(tokens.map((t) => t.holders));
  const activeSpotProviders = meta ? meta.providers.filter((p) => p.enabled).length : null;
  return {
    totalMarketCap: pulse.totalMarketCap,
    weightedChange24h: pulse.weightedChange24h,
    totalVolume24h: pulse.totalVolume24h,
    totalLiquidity,
    totalHolders,
    upCount: pulse.upCount,
    downCount: pulse.downCount,
    verifiedCount: tokens.length,
    newPoolsCount: newTokens.length,
    activeSpotProviders,
    totalSpotProviders: PROVIDER_PROFILES.length,
  };
}

export interface ExploreStatsBarProps {
  readonly tokens: readonly EnrichedToken[];
  readonly newTokens: readonly LaunchpadToken[];
  readonly meta: MetaView | null;
}

/** Top platform & token metrics strip summarizing market cap, 24h volume, liquidity, holders, and live venues. */
export function ExploreStatsBar({ tokens, newTokens, meta }: ExploreStatsBarProps) {
  const s = computeExplorePlatformStats(tokens, newTokens, meta);
  const breadth =
    s.upCount + s.downCount > 0
      ? `${s.upCount} up · ${s.downCount} down (24h)`
      : "Live Solana feed";
  const venuesText =
    s.activeSpotProviders !== null
      ? `${s.activeSpotProviders} / ${s.totalSpotProviders}`
      : `${s.totalSpotProviders}`;

  return (
    <dl className={styles["statsGrid"]} aria-label="Solana token and platform overview">
      <div className={styles["statTile"]}>
        <dt className={styles["statLabel"]}>Market cap</dt>
        <dd className={styles["statMain"]}>
          <span className={styles["statVal"]}>{formatCompact(s.totalMarketCap)}</span>
          {s.weightedChange24h !== null ? (
            <ChangeBadge
              value={s.weightedChange24h}
              variant="arrow"
              className={styles["statChange"] ?? ""}
            />
          ) : null}
        </dd>
        <dd className={styles["statSub"]}>
          {s.verifiedCount} verified tokens
          {s.newPoolsCount > 0 ? ` · ${s.newPoolsCount} new pools` : ""}
        </dd>
      </div>

      <div className={styles["statTile"]}>
        <dt className={styles["statLabel"]}>24h volume</dt>
        <dd className={styles["statMain"]}>
          <span className={styles["statVal"]}>{formatCompact(s.totalVolume24h)}</span>
        </dd>
        <dd className={styles["statSub"]}>{breadth}</dd>
      </div>

      <div className={styles["statTile"]}>
        <dt className={styles["statLabel"]}>Pool liquidity</dt>
        <dd className={styles["statMain"]}>
          <span className={styles["statVal"]}>{formatCompact(s.totalLiquidity)}</span>
        </dd>
        <dd className={styles["statSub"]}>Primary Solana DEX reserves</dd>
      </div>

      <div className={styles["statTile"]}>
        <dt className={styles["statLabel"]}>Token holders</dt>
        <dd className={styles["statMain"]}>
          <span className={styles["statVal"]}>{formatCompactCount(s.totalHolders)}</span>
        </dd>
        <dd className={styles["statSub"]}>Across tracked SPL &amp; Token-2022 mints</dd>
      </div>

      <div className={styles["statTile"]}>
        <dt className={styles["statLabel"]}>Active providers</dt>
        <dd className={styles["statMain"]}>
          <span className={styles["statVal"]}>{venuesText}</span>
        </dd>
        <dd className={styles["statSub"]}>Spot routers, 22 direct AMMs · 8 perps</dd>
      </div>
    </dl>
  );
}
