"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { formatMaxLeverage } from "../markets/health-types";
import { type TokenUniverseWire, universeTokenHref } from "../markets/intelligence-types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./Screener.module.css";
import {
  DEFAULT_TOKEN_FILTERS,
  filterAndSortUniverseTokens,
  isUniverseTokenVerified,
  type TokenFilterState,
  tokenTurnoverPct,
} from "./screener-universe-filter";

export interface ScreenerUniverseTabProps {
  readonly universe: TokenUniverseWire | null;
  readonly loading: boolean;
}

const PAGE_STEP = 30;
const THRESHOLDS: Readonly<Record<string, number>> = {
  "0": 0,
  "1000000": 1_000_000,
  "10000000": 10_000_000,
  "50000000": 50_000_000,
  "100000000": 100_000_000,
  "1000000000": 1_000_000_000,
};

/** Multi-criteria client-side screener over CoinGecko's 200+ Solana ecosystem tokens. */
export function ScreenerUniverseTab({ universe, loading }: ScreenerUniverseTabProps) {
  const [filters, setFilters] = useState<TokenFilterState>(DEFAULT_TOKEN_FILTERS);
  const [visible, setVisible] = useState(PAGE_STEP);

  const allTokens = universe?.tokens ?? [];
  const filtered = useMemo(
    () => filterAndSortUniverseTokens(allTokens, filters),
    [allTokens, filters],
  );
  const shown = filtered.slice(0, visible);

  const update = (patch: Partial<TokenFilterState>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setVisible(PAGE_STEP);
  };

  return (
    <>
      <section className={styles["filterPanel"]} aria-label="Solana token screener filters">
        <div className={styles["filterGrid"]}>
          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Search</span>
            <input
              type="search"
              className={styles["input"]}
              value={filters.query}
              placeholder="Symbol, name, or mint…"
              onChange={(e) => update({ query: e.target.value })}
            />
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Verification</span>
            <select
              className={styles["select"]}
              value={filters.tier}
              onChange={(e) => update({ tier: e.target.value as TokenFilterState["tier"] })}
            >
              <option value="all">All tokens</option>
              <option value="verified">Verified only</option>
              <option value="unverified">Unverified only</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Market Type</span>
            <select
              className={styles["select"]}
              value={filters.venue}
              onChange={(e) => update({ venue: e.target.value as TokenFilterState["venue"] })}
            >
              <option value="all">Spot + Perps</option>
              <option value="perps">Perps available</option>
              <option value="spot_only">Spot only</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Min Market Cap</span>
            <select
              className={styles["select"]}
              value={String(filters.minMcap)}
              onChange={(e) => update({ minMcap: THRESHOLDS[e.target.value] ?? 0 })}
            >
              <option value="0">Any market cap</option>
              <option value="10000000">$10M+</option>
              <option value="100000000">$100M+</option>
              <option value="1000000000">$1B+</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Min 24h Volume</span>
            <select
              className={styles["select"]}
              value={String(filters.minVol)}
              onChange={(e) => update({ minVol: THRESHOLDS[e.target.value] ?? 0 })}
            >
              <option value="0">Any volume</option>
              <option value="1000000">$1M+</option>
              <option value="10000000">$10M+</option>
              <option value="50000000">$50M+</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>24h Momentum</span>
            <select
              className={styles["select"]}
              value={filters.move}
              onChange={(e) => update({ move: e.target.value as TokenFilterState["move"] })}
            >
              <option value="all">Any move</option>
              <option value="gainers">Gainers (&gt; 0%)</option>
              <option value="strong_gainers">Breakouts (+5%+)</option>
              <option value="dips">Pullbacks (-5% or worse)</option>
              <option value="volatile">High volatility (±10%+)</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Sort By</span>
            <select
              className={styles["select"]}
              value={filters.sortBy}
              onChange={(e) => update({ sortBy: e.target.value as TokenFilterState["sortBy"] })}
            >
              <option value="volume">24h Volume</option>
              <option value="marketCap">Market Cap</option>
              <option value="change24h">24h Change</option>
              <option value="change7d">7D Change</option>
              <option value="turnover">Vol / MCap Turnover</option>
            </select>
          </label>
        </div>

        <div className={styles["filterFoot"]}>
          <div className={styles["checksRow"]}>
            <label className={styles["checkLabel"]}>
              <input
                type="checkbox"
                checked={filters.hotTurnover}
                onChange={(e) => update({ hotTurnover: e.target.checked })}
              />
              <span>Hot turnover (24h Vol / MCap ≥ 15%)</span>
            </label>
          </div>
          <div className={styles["applyRow"]}>
            <span className={styles["subMeta"]}>
              {filtered.length} of {allTokens.length} tokens match
            </span>
            <button
              type="button"
              className={styles["ghostBtn"]}
              onClick={() => setFilters(DEFAULT_TOKEN_FILTERS)}
            >
              Reset
            </button>
          </div>
        </div>
      </section>

      <div className={styles["tableCard"]}>
        {shown.length === 0 ? (
          <p className={styles["emptyBox"]}>
            {loading
              ? "Loading CoinGecko Solana ecosystem universe…"
              : "No Solana tokens match your active filters."}
          </p>
        ) : (
          <div className={styles["tableScroll"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Token</th>
                  <th scope="col" className={styles["num"]}>
                    Price
                  </th>
                  <th scope="col" className={styles["num"]}>
                    24h
                  </th>
                  <th scope="col" className={styles["num"]}>
                    7D
                  </th>
                  <th scope="col" className={styles["num"]}>
                    24h Volume
                  </th>
                  <th scope="col" className={styles["num"]}>
                    Market Cap
                  </th>
                  <th scope="col" className={styles["num"]}>
                    Vol/MCap
                  </th>
                  <th scope="col" className={styles["num"]}>
                    7D Trend
                  </th>
                  <th scope="col" className={styles["num"]}>
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t, idx) => {
                  const href = universeTokenHref(t);
                  const lev = formatMaxLeverage(t.maxPerpLeverage);
                  const turn = tokenTurnoverPct(t);
                  const isVerified = isUniverseTokenVerified(t);
                  return (
                    <tr key={t.mint}>
                      <td className={styles["subMeta"]}>{idx + 1}</td>
                      <td>
                        <Link href={href} className={styles["tokenCell"]}>
                          <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={28} />
                          <span className={styles["tokenNames"]}>
                            <span className={styles["tokenSymRow"]}>
                              <strong>{t.symbol}</strong>
                              {lev !== null ? (
                                <span className={styles["levBadge"]}>{lev}</span>
                              ) : null}
                              {isVerified ? (
                                // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                                <img
                                  className={styles["verifiedIcon"]}
                                  src="/brand/verified-badge.png"
                                  width={15}
                                  height={15}
                                  alt="Verified"
                                />
                              ) : null}
                            </span>
                            <span className={styles["subMeta"]}>{t.name}</span>
                          </span>
                        </Link>
                      </td>
                      <td className={styles["num"]}>{formatUsd(t.priceUsd)}</td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={t.change24hPct} variant="arrow" />
                      </td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={t.change7dPct} variant="arrow" />
                      </td>
                      <td className={styles["num"]}>{formatCompact(t.volume24hUsd)}</td>
                      <td className={styles["num"]}>{formatCompact(t.marketCapUsd)}</td>
                      <td className={cx(styles["num"], styles["subMeta"])}>
                        {turn !== null ? `${turn.toFixed(1)}%` : "—"}
                      </td>
                      <td className={styles["num"]}>
                        <DotSpark
                          values={t.sparkline7d}
                          change={t.change7dPct ?? t.change24hPct}
                          size="mini"
                          label={`${t.symbol} 7d trend`}
                        />
                      </td>
                      <td className={styles["num"]}>
                        <Link href={href} className={styles["tradeLink"]}>
                          Trade →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {filtered.length > shown.length ? (
        <div className={styles["applyRow"]}>
          <button
            type="button"
            className={styles["ghostBtn"]}
            onClick={() => setVisible((v) => v + PAGE_STEP)}
          >
            Show more ({shown.length} / {filtered.length})
          </button>
        </div>
      ) : null}
    </>
  );
}
