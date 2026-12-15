"use client";

/**
 * Lazy research sections inside `LaunchpadResearchDrawer`:
 * 1. Live `Executable ($100 quote)` verification via `/api/v1/new-tokens/:mint?probe=1`
 * 2. 5-pillar GT Score bar via `/api/v1/tokens/:mint/intel?deep=1`
 * 3. Early Top Traders preview (top 5) with clean Analyst-tier fallback on Keyless/Demo
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatUsd } from "../../lib/market/catalog";
import { fetchTokenIntelCached, type TokenIntelPayload } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { GtScorePillarsBar } from "./GtScorePillarsBar";
import styles from "./LaunchpadResearchDrawer.module.css";
import {
  fetchExecutableQuoteProbe,
  formatImpactBps,
  formatProbeReason,
  formatSignedUsd,
  formatVenueLabel,
} from "./launchpad-model";
import type { ExecutableQuoteProbe } from "./launchpad-types";

export interface LaunchpadIntelSectionProps {
  readonly mint: string;
  readonly initialProbe?: ExecutableQuoteProbe | null;
  readonly initialIntel?: TokenIntelPayload | null;
}

function traderTotalPnl(realized: number | null, unrealized: number | null): number | null {
  if (realized === null && unrealized === null) return null;
  return (realized ?? 0) + (unrealized ?? 0);
}

function tradersFallbackNote(reason: string | null): string {
  if (reason === "plan_error") {
    return "CoinGecko Analyst tier required for early top-trader intelligence.";
  }
  if (reason === "rate_limited" || reason === "budget") {
    return "Top-trader intelligence temporarily rate-limited.";
  }
  return "No early top traders indexed for this pool yet.";
}

export function LaunchpadIntelSection({
  mint,
  initialProbe,
  initialIntel,
}: LaunchpadIntelSectionProps) {
  const [probe, setProbe] = useState<ExecutableQuoteProbe | null>(initialProbe ?? null);
  const [probeLoading, setProbeLoading] = useState(initialProbe === undefined);
  const [intel, setIntel] = useState<TokenIntelPayload | null>(initialIntel ?? null);
  const [intelLoading, setIntelLoading] = useState(initialIntel === undefined);

  const runProbe = useCallback(
    async (signal?: AbortSignal) => {
      setProbeLoading(true);
      const res = await fetchExecutableQuoteProbe(mint, fetch, signal);
      if (signal?.aborted) return;
      setProbe(res);
      setProbeLoading(false);
    },
    [mint],
  );

  useEffect(() => {
    if (initialProbe !== undefined) {
      setProbe(initialProbe);
      setProbeLoading(false);
      return;
    }
    const controller = new AbortController();
    void runProbe(controller.signal);
    return () => controller.abort();
  }, [initialProbe, runProbe]);

  useEffect(() => {
    if (initialIntel !== undefined) {
      setIntel(initialIntel);
      setIntelLoading(false);
      return;
    }
    let active = true;
    setIntelLoading(true);
    void fetchTokenIntelCached(mint, fetch, { deep: true, days: "7" }).then((payload) => {
      if (!active) return;
      setIntel(payload);
      setIntelLoading(false);
    });
    return () => {
      active = false;
    };
  }, [mint, initialIntel]);

  const probeTone = probeLoading
    ? null
    : probe?.executable
      ? styles["tonePass"]
      : styles["toneReject"];
  const probeStatus = probeLoading ? "Checking…" : probe?.executable ? "Executable" : "Unquoted";

  const traders = (intel?.topTraders ?? []).slice(0, 5);
  const tradersReason = intel?.topTradersReason ?? intel?.reason ?? null;

  return (
    <section className={styles["section"]} aria-label="Execution and on-chain intelligence">
      <div className={styles["probeCard"]} aria-busy={probeLoading}>
        <div className={styles["probeHead"]}>
          <span className={styles["probeTitle"]}>Executable ($100 quote)</span>
          <div className={styles["symRow"]}>
            <span className={cx(styles["probePill"], probeTone)}>{probeStatus}</span>
            <button
              type="button"
              className={styles["recheckBtn"]}
              onClick={() => void runProbe()}
              disabled={probeLoading}
            >
              Re-check
            </button>
          </div>
        </div>

        {probeLoading ? (
          <p className={styles["probeNote"]}>
            Probing direct Solana venues for a live $100 USDC route…
          </p>
        ) : probe?.executable ? (
          <dl className={styles["probeGrid"]}>
            <div className={styles["probeStat"]}>
              <dt>Winning venue</dt>
              <dd>{formatVenueLabel(probe.winningVenue)}</dd>
            </div>
            <div className={styles["probeStat"]}>
              <dt>Est. impact</dt>
              <dd>{formatImpactBps(probe.impactBps)}</dd>
            </div>
            <div className={styles["probeStat"]}>
              <dt>Venues quoted</dt>
              <dd>
                {probe.providersQuoted}/{probe.providersTried}
              </dd>
            </div>
          </dl>
        ) : (
          <p className={styles["probeNote"]}>
            {formatProbeReason(probe?.reason ?? "upstream_unavailable")}
          </p>
        )}
      </div>

      <GtScorePillarsBar
        gtScore={intel?.info?.gtScore ?? null}
        details={intel?.info?.gtScoreDetails}
        loading={intelLoading}
      />

      <div className={styles["tradersCard"]} aria-busy={intelLoading}>
        <div className={styles["probeHead"]}>
          <span className={styles["probeTitle"]}>Early Top Traders</span>
          <span className={styles["metaTag"]}>
            {intelLoading ? "Loading…" : `${traders.length} tracked`}
          </span>
        </div>

        {intelLoading ? (
          <p className={styles["probeNote"]}>Loading early wallet activity…</p>
        ) : traders.length === 0 ? (
          <p className={styles["probeNote"]}>{tradersFallbackNote(tradersReason)}</p>
        ) : (
          <ul className={styles["traderList"]}>
            {traders.map((trader) => {
              const totalPnl = traderTotalPnl(trader.realizedPnlUsd, trader.unrealizedPnlUsd);
              const pnlClass =
                totalPnl === null
                  ? styles["traderPnlFlat"]
                  : totalPnl > 0
                    ? styles["traderPnlPos"]
                    : totalPnl < 0
                      ? styles["traderPnlNeg"]
                      : styles["traderPnlFlat"];
              const buys = trader.totalBuyCount ?? null;
              const sells = trader.totalSellCount ?? null;
              const tradesText =
                buys !== null || sells !== null ? `${buys ?? "—"}B / ${sells ?? "—"}S` : "—";
              return (
                <li key={trader.address} className={styles["traderRow"]}>
                  <div className={styles["traderId"]}>
                    <Link
                      href={`/wallet/${encodeURIComponent(trader.address)}`}
                      className={styles["traderLink"]}
                      prefetch={false}
                    >
                      {trader.label ?? shortAddress(trader.address, 4)}
                    </Link>
                    <span className={styles["traderSub"]}>
                      Avg entry {formatUsd(trader.avgBuyPriceUsd)} · {tradesText}
                    </span>
                  </div>
                  <span className={pnlClass}>{formatSignedUsd(totalPnl)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
