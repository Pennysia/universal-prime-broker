"use client";

import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import { PERPS_VENUE_META } from "../../lib/providers/perps-meta";
import { cx } from "../../lib/ui/cx";
import type { PerpsVenueStatus } from "../markets/types";
import { PerpsVenueLogo, ProviderLogo } from "../ui/ProviderLogo";
import type { ProvidersViewMode } from "./ProvidersToolbar";
import styles from "./providers.module.css";

export { PERPS_VENUE_META };

interface DirectAmmInfo {
  readonly id: string;
  readonly logoProvider?: ProviderId;
  readonly logoVenue?: string;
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
    logoVenue: "phoenix",
    name: "Phoenix",
    kind: "On-chain CLOB",
    summary: "Crankless central limit order book settling atomically in one tx.",
  },
  {
    id: "lifinity",
    logoVenue: "lifinity",
    name: "Lifinity",
    kind: "Proactive MM",
    summary: "Oracle-anchored proactive market maker pools reducing IL.",
  },
  {
    id: "openbook-v2",
    logoVenue: "openbook",
    name: "OpenBook v2",
    kind: "On-chain CLOB",
    summary: "Community-governed central limit order book on Solana mainnet.",
  },
  {
    id: "saros",
    logoVenue: "saros",
    name: "Saros",
    kind: "Constant-product AMM",
    summary: "Solana AMM liquidity pools routed across ecosystem pairs.",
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
  view = "grid",
}: {
  readonly perpsVenues: readonly PerpsVenueStatus[] | null;
  readonly showDirect?: boolean;
  readonly showPerps?: boolean;
  readonly query?: string;
  readonly liveOnly?: boolean;
  readonly view?: ProvidersViewMode;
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
          {view === "list" ? (
            <ul className={styles["list"]}>
              {amms.map((amm) => (
                <li key={amm.id} className={styles["listRowStatic"]}>
                  <span className={styles["listIdentity"]}>
                    {amm.logoProvider !== undefined ? (
                      <ProviderLogo provider={amm.logoProvider} label={amm.name} size={32} />
                    ) : amm.logoVenue !== undefined ? (
                      <PerpsVenueLogo venue={amm.logoVenue} label={amm.name} size={32} />
                    ) : null}
                    <span className={styles["listNameBlock"]}>
                      <span className={styles["listName"]}>{amm.name}</span>
                      <span className={styles["listKind"]}>{amm.kind}</span>
                    </span>
                  </span>
                  <span className={styles["listSummary"]}>{amm.summary}</span>
                  <span className={styles["listRight"]}>
                    <span className={cx(styles["status"], styles["statusUp"])}>On-chain</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <ul className={styles["ammGrid"]}>
              {amms.map((amm) => (
                <li key={amm.id} className={styles["ammCard"]}>
                  <div className={styles["ammTop"]}>
                    <span className={styles["cardHead"]}>
                      {amm.logoProvider !== undefined ? (
                        <ProviderLogo provider={amm.logoProvider} label={amm.name} size={22} />
                      ) : amm.logoVenue !== undefined ? (
                        <PerpsVenueLogo venue={amm.logoVenue} label={amm.name} size={22} />
                      ) : null}
                      <span className={styles["ammName"]}>{amm.name}</span>
                    </span>
                    <span className={styles["ammKind"]}>{amm.kind}</span>
                  </div>
                  <p className={styles["about"]}>{amm.summary}</p>
                </li>
              ))}
            </ul>
          )}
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
          <ul className={view === "list" ? styles["list"] : styles["cards"]}>
            {perps.map((venue) => {
              const live = perpsById.get(venue.id);
              const cls = live === undefined ? "statusMuted" : live.ok ? "statusUp" : "statusWarn";
              const statusText =
                live === undefined ? "Checking…" : live.ok ? `${live.count} live` : "Offline";
              return (
                <li key={venue.id}>
                  {view === "list" ? (
                    <Link href="/perps" className={styles["listRow"]}>
                      <span className={styles["listIdentity"]}>
                        <PerpsVenueLogo venue={venue.id} label={venue.name} size={32} />
                        <span className={styles["listNameBlock"]}>
                          <span className={styles["listName"]}>{venue.name}</span>
                          <span className={styles["listKind"]}>{venue.kind}</span>
                        </span>
                      </span>
                      <span className={styles["listSummary"]}>{venue.summary}</span>
                      <span className={styles["listRight"]}>
                        <span className={cx(styles["status"], styles[cls])}>{statusText}</span>
                        <span className={styles["listChev"]} aria-hidden="true">
                          ›
                        </span>
                      </span>
                    </Link>
                  ) : (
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
                          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              d="M7 17L17 7M9 7h8v8"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                      </span>
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
