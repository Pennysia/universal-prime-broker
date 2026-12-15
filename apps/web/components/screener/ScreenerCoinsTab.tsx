"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./Screener.module.css";
import { ScreenerCoinsFilters } from "./ScreenerCoinsFilters";
import {
  buildCoinsScreenerApiUrl,
  type CoinsFilterState,
  type CoinsScreenerApiResponse,
  DEFAULT_COINS_FILTERS,
  type MegafilterCoinWire,
} from "./screener-coins-types";

export interface ScreenerCoinsTabProps {
  readonly initialData?: CoinsScreenerApiResponse | null;
  readonly fetchFn?: typeof fetch;
}

const REVIEWED_BY_CG_ID = new Map<string, string>(
  REVIEWED_TOKENS.filter((t) => t.coingeckoId !== null).map((t) => [
    t.coingeckoId as string,
    t.symbol,
  ]),
);

const MAX_PAGE = 10;

/** Fundamental Coins Screener tab powered by `/api/v1/market/coins-screener` (Analyst+). */
export function ScreenerCoinsTab({ initialData, fetchFn = fetch }: ScreenerCoinsTabProps) {
  const [filters, setFilters] = useState<CoinsFilterState>(DEFAULT_COINS_FILTERS);
  const [coins, setCoins] = useState<readonly MegafilterCoinWire[]>(initialData?.coins ?? []);
  const [loading, setLoading] = useState(initialData === undefined);
  const [reason, setReason] = useState<string | null>(initialData?.reason ?? null);
  const [tierRequired, setTierRequired] = useState<"analyst" | null>(
    initialData?.tierRequired ?? null,
  );
  const activeCtrl = useRef<AbortController | null>(null);

  const runScreen = useCallback(
    async (next: CoinsFilterState) => {
      activeCtrl.current?.abort();
      const ctrl = new AbortController();
      activeCtrl.current = ctrl;
      setLoading(true);
      setReason(null);
      setTierRequired(null);
      try {
        const res = await fetchFn(buildCoinsScreenerApiUrl(next), {
          headers: { accept: "application/json" },
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (!res.ok) {
          setCoins([]);
          setReason(`HTTP ${res.status}`);
          return;
        }
        const body = (await res.json().catch(() => null)) as CoinsScreenerApiResponse | null;
        if (ctrl.signal.aborted) return;
        if (body !== null && Array.isArray(body.coins)) {
          setCoins(body.coins);
          setReason(body.reason);
          setTierRequired(body.tierRequired ?? null);
        } else {
          setCoins([]);
          setReason("bad_response");
        }
      } catch {
        if (!ctrl.signal.aborted) {
          setCoins([]);
          setReason("unreachable");
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    },
    [fetchFn],
  );

  useEffect(() => {
    if (initialData !== undefined) return;
    void runScreen(DEFAULT_COINS_FILTERS);
    return () => activeCtrl.current?.abort();
  }, [initialData, runScreen]);

  const applyFilters = (next: CoinsFilterState) => {
    setFilters(next);
    void runScreen(next);
  };

  const isAnalystGated = tierRequired === "analyst" || reason === "plan_error";

  return (
    <>
      <ScreenerCoinsFilters
        filters={filters}
        loading={loading}
        onChange={setFilters}
        onApply={applyFilters}
      />

      {isAnalystGated ? (
        <div className={styles["tierNotice"]} role="status">
          <strong>Analyst tier required:</strong> Global Megafilter screening requires a CoinGecko
          Analyst plan or higher. Switch to <strong>Solana</strong> scope for Solana ecosystem
          screening on Demo/Keyless tiers.
        </div>
      ) : reason !== null ? (
        <p className={styles["warnBanner"]} role="alert">
          Coins screener unavailable ({reason}).
        </p>
      ) : null}

      <div className={styles["tableCard"]}>
        {coins.length === 0 ? (
          <p className={styles["emptyBox"]}>
            {loading
              ? "Screening CoinGecko coins…"
              : isAnalystGated
                ? "Configure an Analyst+ CoinGecko key to unlock global coins screening."
                : "No coins match your active filter criteria."}
          </p>
        ) : (
          <div className={styles["tableScroll"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Coin</th>
                  <th scope="col" className={styles["num"]}>
                    Price
                  </th>
                  <th scope="col" className={styles["num"]}>
                    1h
                  </th>
                  <th scope="col" className={styles["num"]}>
                    24h
                  </th>
                  <th scope="col" className={styles["num"]}>
                    7d
                  </th>
                  <th scope="col" className={styles["num"]}>
                    24h Volume
                  </th>
                  <th scope="col" className={styles["num"]}>
                    Market Cap
                  </th>
                  <th scope="col" className={styles["num"]}>
                    FDV
                  </th>
                  <th scope="col" className={styles["num"]}>
                    ATH %
                  </th>
                </tr>
              </thead>
              <tbody>
                {coins.map((c, idx) => {
                  const reviewedSym = REVIEWED_BY_CG_ID.get(c.id) ?? null;
                  return (
                    <tr key={c.id}>
                      <td className={styles["colRank"]}>{c.marketCapRank ?? idx + 1}</td>
                      <td>
                        {reviewedSym !== null ? (
                          <Link href={tokenPath(reviewedSym)} className={styles["tokenCell"]}>
                            <TokenLogo url={c.logoUrl} mint={null} symbol={c.symbol} size={28} />
                            <span className={styles["tokenNames"]}>
                              <strong>{c.symbol}</strong>
                              <span className={styles["subMeta"]}>{c.name}</span>
                            </span>
                          </Link>
                        ) : (
                          <a
                            href={`https://www.coingecko.com/en/coins/${encodeURIComponent(c.id)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={styles["tokenCell"]}
                          >
                            <TokenLogo url={c.logoUrl} mint={null} symbol={c.symbol} size={28} />
                            <span className={styles["tokenNames"]}>
                              <strong>{c.symbol}</strong>
                              <span className={styles["subMeta"]}>{c.name}</span>
                            </span>
                          </a>
                        )}
                      </td>
                      <td className={styles["num"]}>{formatUsd(c.priceUsd)}</td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={c.change1hPct} variant="arrow" />
                      </td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={c.change24hPct} variant="arrow" />
                      </td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={c.change7dPct} variant="arrow" />
                      </td>
                      <td className={styles["num"]}>{formatCompact(c.volume24hUsd)}</td>
                      <td className={styles["num"]}>{formatCompact(c.marketCapUsd)}</td>
                      <td className={styles["num"]}>{formatCompact(c.fdvUsd)}</td>
                      <td className={styles["num"]}>
                        <ChangeBadge value={c.athChangePct} variant="arrow" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {coins.length > 0 || filters.page > 1 ? (
        <nav className={styles["pagerBar"]} aria-label="Coins screener pagination">
          <button
            type="button"
            className={styles["pagerBtn"]}
            disabled={filters.page <= 1 || loading}
            onClick={() => applyFilters({ ...filters, page: filters.page - 1 })}
          >
            ← Prev
          </button>
          <span className={styles["pagerText"]}>
            Page {filters.page} of {MAX_PAGE}
          </span>
          <button
            type="button"
            className={styles["pagerBtn"]}
            disabled={filters.page >= MAX_PAGE || coins.length < 20 || loading}
            onClick={() => applyFilters({ ...filters, page: filters.page + 1 })}
          >
            Next →
          </button>
        </nav>
      ) : null}
    </>
  );
}
