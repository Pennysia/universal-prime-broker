"use client";

/** CoinGecko Analyst Pro Top Holders / Whale Concentration panel for `/t/[symbol]`. */

import { isAddress } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { TokenSmartMoneyPanel } from "./TokenSmartMoneyPanel";
import styles from "./TopHoldersPanel.module.css";

export interface TopHolderEntry {
  readonly rank: number;
  readonly address: string;
  readonly label: string | null;
  readonly amount: string | null;
  readonly percentage: number | null;
  readonly valueUsd: number | null;
}

export interface TopHoldersPayload {
  readonly mint: string;
  readonly holders: readonly TopHolderEntry[];
  readonly top10Pct: number | null;
  readonly top20Pct: number | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
}

export interface TopHoldersPanelProps {
  readonly symbol: string;
  readonly mint?: string;
  readonly currentPriceUsd?: number | null;
  readonly initialData?: TopHoldersPayload | null;
  readonly initialIntel?: TokenIntelPayload | null;
  readonly initialLpLockedPct?: number | null;
}

const DEFAULT_VISIBLE = 10;

export function concentrationTone(pct: number): "low" | "mod" | "high" {
  return pct >= 60 ? "high" : pct >= 30 ? "mod" : "low";
}

function pillToneClass(pct: number): string {
  const tone = concentrationTone(pct);
  return styles[tone === "high" ? "pillHigh" : tone === "mod" ? "pillMod" : "pillLow"] ?? "";
}

function barFillForPct(pct: number): string {
  return pct >= 20 ? "var(--negative)" : pct >= 10 ? "var(--warn)" : "var(--primary)";
}

function formatPct(pct: number | null, digits = 2): string {
  return pct === null || !Number.isFinite(pct) || pct < 0 ? "—" : `${pct.toFixed(digits)}%`;
}

export function TopHoldersPanel({
  symbol,
  mint,
  currentPriceUsd = null,
  initialData = null,
  initialIntel,
  initialLpLockedPct,
}: TopHoldersPanelProps) {
  const [data, setData] = useState<TopHoldersPayload | null>(initialData);
  const [loading, setLoading] = useState<boolean>(initialData === null);
  const [failed, setFailed] = useState<boolean>(false);
  const [showAll, setShowAll] = useState<boolean>(false);

  useEffect(() => {
    if (initialData !== null) {
      setData(initialData);
      setLoading(false);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setShowAll(false);
    const url = `/api/v1/tokens/${encodeURIComponent(symbol)}/top-holders`;
    fetch(url, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TopHoldersPayload;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setData(payload);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setData(null);
        setFailed(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [symbol, initialData]);

  const holders = data?.holders ?? [];
  const hasHolders = holders.length > 0 && (data?.reason ?? null) === null;
  const visible = showAll ? holders : holders.slice(0, DEFAULT_VISIBLE);
  const hasMore = holders.length > DEFAULT_VISIBLE;

  const tokenKey = mint ?? symbol;

  return (
    <div className={styles["panelStack"]}>
      <section
        className={styles["card"]}
        aria-labelledby="pd-top-holders-title"
        aria-busy={loading}
      >
        <div className={styles["head"]}>
          <div className={styles["titleRow"]}>
            <h3 id="pd-top-holders-title" className={styles["title"]}>
              Top holders
            </h3>
            <span className={styles["proBadge"]}>CoinGecko Analyst Pro</span>
          </div>

          {hasHolders ? (
            <div className={styles["pills"]}>
              {data?.top10Pct != null ? (
                <span className={cx(styles["pill"], pillToneClass(data.top10Pct))}>
                  Top 10: {formatPct(data.top10Pct, 1)}
                </span>
              ) : null}
              {data?.top20Pct != null ? (
                <span className={cx(styles["pill"], pillToneClass(data.top20Pct))}>
                  Top 20: {formatPct(data.top20Pct, 1)}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {loading ? (
          <p className={styles["empty"]} role="status">
            Loading {symbol} top holder concentration…
          </p>
        ) : failed || !hasHolders ? (
          <p className={styles["empty"]} role="status">
            Top holder concentration unavailable for {symbol}
            {data?.reason ? ` (${data.reason})` : ""}.
          </p>
        ) : (
          <div className={styles["tableWrap"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Wallet</th>
                  <th scope="col" className={styles["end"]}>
                    Supply %
                  </th>
                  <th scope="col" className={styles["end"]}>
                    USD Value
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((holder) => {
                  const href = isAddress(holder.address)
                    ? `https://solscan.io/account/${holder.address}`
                    : null;
                  const pct =
                    holder.percentage !== null && Number.isFinite(holder.percentage)
                      ? Math.max(0, Math.min(100, holder.percentage))
                      : null;
                  return (
                    <tr key={`${holder.rank}-${holder.address}`}>
                      <td className={styles["rank"]}>{holder.rank}</td>
                      <td>
                        <span className={styles["walletCell"]}>
                          {href !== null ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles["walletLink"]}
                              title={holder.address}
                            >
                              {shortAddress(holder.address)}
                            </a>
                          ) : (
                            <span className={styles["walletLink"]}>
                              {shortAddress(holder.address)}
                            </span>
                          )}
                          {holder.label ? (
                            <span className={styles["labelPill"]} title={holder.label}>
                              {holder.label}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className={styles["end"]}>
                        <span className={styles["shareCell"]}>
                          <svg viewBox="0 0 100 6" className={styles["barSvg"]} aria-hidden="true">
                            <rect
                              x={0}
                              y={0}
                              width={100}
                              height={6}
                              rx={3}
                              fill="var(--surface-raised)"
                            />
                            {pct !== null && pct > 0 ? (
                              <rect
                                x={0}
                                y={0}
                                width={Math.max(2, Math.round(pct * 10) / 10)}
                                height={6}
                                rx={3}
                                fill={barFillForPct(pct)}
                              />
                            ) : null}
                          </svg>
                          <span className={styles["pctText"]}>{formatPct(holder.percentage)}</span>
                        </span>
                      </td>
                      <td className={styles["end"]}>{formatCompact(holder.valueUsd)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className={styles["foot"]}>
          {hasHolders && hasMore ? (
            <button
              type="button"
              className={styles["toggleBtn"]}
              onClick={() => setShowAll((prev) => !prev)}
            >
              {showAll ? "Show top 10" : `Show all (${holders.length})`}
            </button>
          ) : null}
          <p className={styles["credit"]}>Data provided by CoinGecko</p>
        </div>
      </section>
      <TokenSmartMoneyPanel
        tokenKey={tokenKey}
        symbol={symbol}
        currentPriceUsd={currentPriceUsd}
        {...(initialIntel !== undefined ? { initialIntel } : {})}
        {...(initialLpLockedPct !== undefined ? { initialLpLockedPct } : {})}
      />
    </div>
  );
}
