"use client";

import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import type { PerpsVenueId, PerpsVenueStatus } from "../markets/types";
import { PerpsVenueLogo, ProviderLogo } from "../ui/ProviderLogo";
import styles from "./providers.module.css";

interface DirectAmmInfo {
  readonly id: string;
  readonly logoProvider?: ProviderId;
  readonly name: string;
  readonly kind: string;
  readonly summary: string;
}

export const DIRECT_SOLANA_AMMS: readonly DirectAmmInfo[] = [
  {
    id: "raydium-cpmm",
    logoProvider: "raydium_cpmm",
    name: "Raydium CPMM",
    kind: "Constant-product AMM",
    summary: "Standard xy=k pools supporting SPL Token and Token-2022 mints.",
  },
  {
    id: "raydium-clmm",
    logoProvider: "raydium_clmm",
    name: "Raydium CLMM",
    kind: "Concentrated liquidity",
    summary: "Tick-range concentrated pools for tight major-pair spreads.",
  },
  {
    id: "raydium-amm-v4",
    logoProvider: "raydium_amm",
    name: "Raydium AMM v4",
    kind: "Legacy hybrid AMM",
    summary: "Deep legacy Solana pools paired with OpenBook liquidity.",
  },
  {
    id: "orca-whirlpool",
    logoProvider: "orca",
    name: "Orca Whirlpool",
    kind: "Concentrated liquidity",
    summary: "Concentrated liquidity pools across SOL, stablecoins, and LSTs.",
  },
  {
    id: "meteora-dlmm",
    logoProvider: "meteora_dlmm",
    name: "Meteora DLMM",
    kind: "Dynamic bin AMM",
    summary: "Zero-slippage discrete price bins with dynamic volatility fees.",
  },
  {
    id: "meteora-damm",
    logoProvider: "meteora_damm_v2",
    name: "Meteora DAMM v2",
    kind: "Dynamic AMM",
    summary: "Programmable fee curve pools for high-turnover spot pairs.",
  },
  {
    id: "meteora-pools",
    logoProvider: "meteora_damm_v1",
    name: "Meteora Pools",
    kind: "Stable & volatile pools",
    summary: "Multi-asset stable and LST pools with yield-aware reserves.",
  },
  {
    id: "pumpswap",
    logoProvider: "pumpswap",
    name: "PumpSwap",
    kind: "Constant-product AMM",
    summary: "Native Solana launchpad graduation pools for high-velocity tokens.",
  },
  {
    id: "phoenix",
    name: "Phoenix",
    kind: "On-chain CLOB",
    summary: "Crankless central limit order book settling atomically in one tx.",
  },
  {
    id: "lifinity",
    name: "Lifinity",
    kind: "Proactive MM",
    summary: "Oracle-anchored proactive market maker pools reducing IL.",
  },
  {
    id: "openbook-v2",
    name: "OpenBook v2",
    kind: "On-chain CLOB",
    summary: "Community-governed central limit order book on Solana mainnet.",
  },
  {
    id: "saros",
    name: "Saros",
    kind: "Constant-product AMM",
    summary: "Solana AMM liquidity pools routed across ecosystem pairs.",
  },
];

export const PERPS_VENUE_META: readonly {
  readonly id: PerpsVenueId;
  readonly name: string;
  readonly kind: string;
  readonly summary: string;
}[] = [
  {
    id: "pacifica",
    name: "Pacifica",
    kind: "Solana-native · Hybrid L2 CLOB",
    summary:
      "High-throughput Solana perpetual orderbook with live L2 depth and cross/isolated margin.",
  },
  {
    id: "phoenix",
    name: "Phoenix Perps",
    kind: "Solana-native · On-chain CLOB",
    summary: "Orderbook perpetual markets with transparent L2 depth and risk-factored margin.",
  },
  {
    id: "jupiter_perps",
    name: "Jupiter Perps",
    kind: "Solana-native · JLP Pool Perps",
    summary:
      "Oracle-priced SOL, ETH, and BTC perpetual liquidity backed directly by on-chain JLP custody.",
  },
  {
    id: "gmtrade",
    name: "GMTrade",
    kind: "Solana-native · On-chain Perps",
    summary:
      "Solana-native perpetual futures venue with oracle-priced execution and on-chain margin.",
  },
  {
    id: "hyperliquid",
    name: "Hyperliquid",
    kind: "Omnichain · L1 CLOB",
    summary:
      "High-liquidity perpetual orderbook with live L2 depth, hourly funding, and broad asset coverage.",
  },
  {
    id: "orderly",
    name: "Orderly",
    kind: "Omnichain · Shared CLOB",
    summary:
      "Cross-chain omnichain perpetual orderbook aggregating liquidity across EVM and Solana markets.",
  },
  {
    id: "lighter",
    name: "Lighter",
    kind: "Omnichain · ZK CLOB",
    summary:
      "Verifiable zero-knowledge perpetual orderbook with low-fee execution and transparent margin tiers.",
  },
  {
    id: "aster",
    name: "Aster",
    kind: "Omnichain · Multi-chain CLOB",
    summary:
      "Multi-chain perpetual exchange with live L2 orderbook depth and deep USDT-quoted pairs.",
  },
];

export function matchesVenueQuery(
  item: { readonly name: string; readonly kind: string; readonly summary: string },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  return (
    item.name.toLowerCase().includes(q) ||
    item.kind.toLowerCase().includes(q) ||
    item.summary.toLowerCase().includes(q)
  );
}

/** Layers 2 & 3 of the `/providers` hub: Direct On-Chain Solana AMMs + 8 Live Perps Venues. */
export function ExecutionLayers({
  perpsVenues,
  showDirect = true,
  showPerps = true,
  query = "",
  liveOnly = false,
}: {
  readonly perpsVenues: readonly PerpsVenueStatus[] | null;
  readonly showDirect?: boolean;
  readonly showPerps?: boolean;
  readonly query?: string;
  readonly liveOnly?: boolean;
}) {
  const perpsById = new Map((perpsVenues ?? []).map((v) => [v.venue, v]));
  const amms = showDirect ? DIRECT_SOLANA_AMMS.filter((a) => matchesVenueQuery(a, query)) : [];
  const perps = showPerps
    ? PERPS_VENUE_META.filter((v) => {
        if (!matchesVenueQuery(v, query)) return false;
        if (!liveOnly) return true;
        return perpsById.get(v.id)?.ok === true;
      })
    : [];

  return (
    <>
      {amms.length > 0 ? (
        <section className={styles["section"]} aria-labelledby="direct-amms-heading">
          <div className={styles["catHead"]}>
            <h2 id="direct-amms-heading">
              Direct on-chain Solana AMMs <span className={styles["count"]}>{amms.length}</span>
            </h2>
            <p>Native Solana liquidity pools &amp; orderbooks accessed through direct routing</p>
          </div>
          <ul className={styles["ammGrid"]}>
            {amms.map((amm) => (
              <li key={amm.id} className={styles["ammCard"]}>
                <div className={styles["ammTop"]}>
                  <span className={styles["cardHead"]}>
                    {amm.logoProvider !== undefined ? (
                      <ProviderLogo provider={amm.logoProvider} label={amm.name} size={22} />
                    ) : amm.id === "phoenix" ? (
                      <PerpsVenueLogo venue="phoenix" label={amm.name} size={22} />
                    ) : null}
                    <span className={styles["ammName"]}>{amm.name}</span>
                  </span>
                  <span className={styles["ammKind"]}>{amm.kind}</span>
                </div>
                <p className={styles["about"]}>{amm.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {perps.length > 0 ? (
        <section className={styles["section"]} aria-labelledby="perps-venues-heading">
          <div className={styles["catHead"]}>
            <h2 id="perps-venues-heading">
              Solana Perps venues <span className={styles["count"]}>{perps.length}</span>
            </h2>
            <p>Live cross-venue perpetual markets, L2 orderbooks, and margin comparison</p>
          </div>
          <ul className={styles["cards"]}>
            {perps.map((venue) => {
              const live = perpsById.get(venue.id);
              const cls = live === undefined ? "statusMuted" : live.ok ? "statusUp" : "statusWarn";
              const statusText =
                live === undefined ? "Checking…" : live.ok ? `${live.count} live` : "Offline";
              return (
                <li key={venue.id}>
                  <Link href="/perps" className={styles["card"]}>
                    <span className={styles["cardHead"]}>
                      <PerpsVenueLogo venue={venue.id} label={venue.name} size={32} />
                      <span className={styles["cardName"]}>{venue.name}</span>
                      <span className={cx(styles["status"], styles[cls])}>{statusText}</span>
                    </span>
                    <span className={styles["about"]}>{venue.summary}</span>
                    <span className={styles["cardFoot"]}>
                      <span>{venue.kind}</span>
                      <span className={styles["go"]} aria-hidden="true">
                        Open Perps →
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
