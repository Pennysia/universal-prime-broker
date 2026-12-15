"use client";

/**
 * Smart-Money Top 10 Traders cost-basis table + 4-band holder distribution & 7d/30d holder trend
 * panel for `/t/[symbol]` Holders tab. Fetches `/api/v1/tokens/:key/intel?deep=1&days=30` lazily
 * and fails closed on keyless/demo tiers without synthesizing traders or holder history.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { fetchTokenIntelCached, type TokenIntelPayload } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { fetchTokenFundamentalsCached } from "./fundamentals-client";
import { TokenSmartMoneyHoldersCard } from "./TokenSmartMoneyHoldersCard";
import {
  computeCostBasisDeltaPct,
  formatSignedCompactUsd,
  formatSignedPct,
  resolveSmartMoneyAvgEntryUsd,
  safeSolscanAccountHref,
} from "./TokenSmartMoneyMath";
import styles from "./TokenSmartMoneyPanel.module.css";

export interface TokenSmartMoneyPanelProps {
  readonly tokenKey: string;
  readonly symbol: string;
  readonly currentPriceUsd?: number | null;
  readonly defaultDays?: "7" | "30";
  readonly initialIntel?: TokenIntelPayload | null;
  readonly initialLpLockedPct?: number | null;
}

export function TokenSmartMoneyPanel({
  tokenKey,
  symbol,
  currentPriceUsd = null,
  defaultDays = "30",
  initialIntel,
  initialLpLockedPct,
}: TokenSmartMoneyPanelProps) {
  const [days, setDays] = useState<"7" | "30">(defaultDays);
  const [intel, setIntel] = useState<TokenIntelPayload | null>(initialIntel ?? null);
  const [loading, setLoading] = useState<boolean>(initialIntel === undefined);
  const [lpLockedPct, setLpLockedPct] = useState<number | null>(initialLpLockedPct ?? null);

  useEffect(() => {
    if (initialIntel !== undefined && days === defaultDays) {
      setIntel(initialIntel);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void fetchTokenIntelCached(tokenKey, fetch, { deep: true, days }).then((payload) => {
      if (!active) return;
      setIntel(payload);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [tokenKey, days, initialIntel, defaultDays]);

  useEffect(() => {
    if (initialLpLockedPct !== undefined) {
      setLpLockedPct(initialLpLockedPct);
      return;
    }
    let active = true;
    void fetchTokenFundamentalsCached(tokenKey).then((f) => {
      if (!active) return;
      setLpLockedPct(f?.security.rugcheck?.lpLockedPct ?? null);
    });
    return () => {
      active = false;
    };
  }, [tokenKey, initialLpLockedPct]);

  const distribution = intel?.holderDistribution ?? intel?.info?.holderDistribution ?? null;
  const holdersCount = intel?.info?.holdersCount ?? null;
  const holdersChart = intel?.holdersChart ?? null;
  const holdersChartReason = intel?.holdersChartReason ?? intel?.reason ?? null;

  const traders = (intel?.topTraders ?? []).slice(0, 10);
  const hasTraders = traders.length > 0 && (intel?.reason ?? null) === null;
  const tradersReason = intel?.topTradersReason ?? intel?.reason ?? null;
  const smartMoneyAvgEntryUsd = resolveSmartMoneyAvgEntryUsd(intel);
  const avgDeltaPct = computeCostBasisDeltaPct(currentPriceUsd, smartMoneyAvgEntryUsd);

  return (
    <div className={styles["stack"]}>
      <TokenSmartMoneyHoldersCard
        symbol={symbol}
        days={days}
        onDaysChange={setDays}
        distribution={distribution}
        holdersCount={holdersCount}
        lpLockedPct={lpLockedPct}
        holdersChart={holdersChart}
        holdersChartReason={holdersChartReason}
        loading={loading}
      />

      <section
        className={styles["card"]}
        aria-labelledby="pd-smart-money-title"
        aria-busy={loading}
      >
        <div className={styles["head"]}>
          <div className={styles["titleRow"]}>
            <h3 id="pd-smart-money-title" className={styles["title"]}>
              Smart-Money Top 10 Traders
            </h3>
            <span className={styles["badge"]}>CoinGecko Analyst Pro</span>
          </div>

          {smartMoneyAvgEntryUsd !== null ? (
            <div className={styles["pills"]}>
              <span className={styles["pill"]}>Avg entry {formatUsd(smartMoneyAvgEntryUsd)}</span>
              {avgDeltaPct !== null ? (
                <span
                  className={cx(
                    styles["pill"],
                    avgDeltaPct >= 0 ? styles["pillPos"] : styles["pillNeg"],
                  )}
                >
                  {formatSignedPct(avgDeltaPct)} vs live
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {loading ? (
          <p className={styles["empty"]} role="status">
            Loading {symbol} smart-money cost basis…
          </p>
        ) : !hasTraders ? (
          <p className={styles["empty"]} role="status">
            Smart-money top traders unavailable for {symbol}
            {tradersReason ? ` (${tradersReason})` : ""} — requires CoinGecko Analyst Pro tier.
          </p>
        ) : (
          <div className={styles["tableWrap"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Wallet</th>
                  <th scope="col" className={styles["end"]}>
                    Avg Buy
                  </th>
                  <th scope="col" className={styles["end"]}>
                    Cost-Basis Δ
                  </th>
                  <th scope="col" className={styles["end"]}>
                    Realized PnL
                  </th>
                  <th scope="col" className={styles["end"]}>
                    Unrealized PnL
                  </th>
                  <th scope="col" className={styles["end"]}>
                    Buy / Sell Vol
                  </th>
                </tr>
              </thead>
              <tbody>
                {traders.map((t, idx) => {
                  const href = safeSolscanAccountHref(t.address, t.explorerUrl);
                  const deltaPct = computeCostBasisDeltaPct(currentPriceUsd, t.avgBuyPriceUsd);
                  const swaps =
                    t.totalBuyCount !== null || t.totalSellCount !== null
                      ? `${t.totalBuyCount ?? 0}B / ${t.totalSellCount ?? 0}S`
                      : null;
                  return (
                    <tr key={t.address}>
                      <td className={styles["rank"]}>{idx + 1}</td>
                      <td>
                        <span className={styles["walletCell"]}>
                          <Link
                            href={`/wallet/${encodeURIComponent(t.address)}`}
                            className={styles["walletLink"]}
                            title={t.address}
                          >
                            {shortAddress(t.address)}
                          </Link>
                          {href !== null ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles["labelPill"]}
                              aria-label={`View ${shortAddress(t.address)} on Solscan`}
                              title="View on Solscan"
                            >
                              ↗
                            </a>
                          ) : null}
                          {t.label ? (
                            <span className={styles["labelPill"]} title={t.label}>
                              {t.label}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className={styles["end"]}>
                        {t.avgBuyPriceUsd !== null && t.avgBuyPriceUsd > 0
                          ? formatUsd(t.avgBuyPriceUsd)
                          : "—"}
                      </td>
                      <td
                        className={cx(
                          styles["end"],
                          deltaPct !== null
                            ? deltaPct >= 0
                              ? styles["pos"]
                              : styles["neg"]
                            : styles["muted"],
                        )}
                      >
                        {formatSignedPct(deltaPct)}
                      </td>
                      <td
                        className={cx(
                          styles["end"],
                          t.realizedPnlUsd !== null
                            ? t.realizedPnlUsd >= 0
                              ? styles["pos"]
                              : styles["neg"]
                            : styles["muted"],
                        )}
                      >
                        {formatSignedCompactUsd(t.realizedPnlUsd)}
                      </td>
                      <td
                        className={cx(
                          styles["end"],
                          t.unrealizedPnlUsd !== null
                            ? t.unrealizedPnlUsd >= 0
                              ? styles["pos"]
                              : styles["neg"]
                            : styles["muted"],
                        )}
                      >
                        {formatSignedCompactUsd(t.unrealizedPnlUsd)}
                      </td>
                      <td className={styles["end"]}>
                        <span className={styles["volStack"]}>
                          <span>
                            {formatCompact(t.totalBuyUsd)} / {formatCompact(t.totalSellUsd)}
                          </span>
                          {swaps !== null ? (
                            <span className={styles["volSub"]}>{swaps}</span>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <p className={styles["credit"]}>Data provided by CoinGecko</p>
      </section>
    </div>
  );
}
