"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { SkeletonTable } from "../ui/Skeleton";
import { ChangeBadge } from "../visuals/Change";
import styles from "./DeepPoolsPanel.module.css";

export interface DeepPoolRow {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly baseTokenMint: string | null;
}

export interface DeepPoolsWire {
  readonly pools: readonly DeepPoolRow[];
  readonly observedAt: number;
  readonly fallback?: "network_pools" | null;
}

export interface DeepPoolsPanelProps {
  readonly initialPools?: readonly DeepPoolRow[] | null;
  readonly initialFallback?: "network_pools" | null;
  readonly fetchFn?: typeof fetch;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const MAX_ROWS = 10;
const REVIEWED_BY_MINT = new Map<string, string>(
  REVIEWED_TOKENS.map((token) => [token.mint, token.symbol]),
);

function formatDexLabel(dex: string | null): string {
  if (dex === null) return "—";
  return dex.replace(/[-_]+/g, " ");
}

function buySharePct(buys: number | null, sells: number | null): number | null {
  if (buys === null || sells === null) return null;
  const total = buys + sells;
  if (total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((buys / total) * 100)));
}

/** Top 10 deepest Solana DEX pools from CoinGecko Onchain Megafilter (Demo fallback via network pools). */
export function DeepPoolsPanel({
  initialPools,
  initialFallback = null,
  fetchFn = defaultFetch,
}: DeepPoolsPanelProps) {
  const [pools, setPools] = useState<readonly DeepPoolRow[]>(initialPools ?? []);
  const [fallback, setFallback] = useState<"network_pools" | null>(initialFallback);
  const [loading, setLoading] = useState(initialPools === undefined);

  useEffect(() => {
    if (initialPools !== undefined) return;
    const ctrl = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const res = await fetchFn("/api/v1/market/pools/top", {
          headers: { accept: "application/json" },
          signal: ctrl.signal,
        });
        const body = res.ok ? ((await res.json().catch(() => null)) as DeepPoolsWire | null) : null;
        if (ctrl.signal.aborted) return;
        if (body !== null && Array.isArray(body.pools) && body.pools.length > 0) {
          setPools(body.pools);
          setFallback(body.fallback ?? null);
          return;
        }
        const fbRes = await fetchFn("/api/v1/market/screener?preset=deep_liquidity", {
          headers: { accept: "application/json" },
          signal: ctrl.signal,
        });
        const fbBody = fbRes.ok
          ? ((await fbRes.json().catch(() => null)) as DeepPoolsWire | null)
          : null;
        if (!ctrl.signal.aborted && fbBody !== null && Array.isArray(fbBody.pools)) {
          setPools(fbBody.pools);
          setFallback(fbBody.fallback ?? (fbBody.pools.length > 0 ? "network_pools" : null));
        }
      } catch {
        // fail closed
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [initialPools, fetchFn]);

  const rows = pools.slice(0, MAX_ROWS);

  return (
    <div className={styles["panel"]}>
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h3 className={styles["title"]}>Deepest Solana DEX pools</h3>
          <span className={styles["hint"]}>
            {fallback === "network_pools"
              ? "Top 10 Solana network pools (Demo fallback)"
              : "Top 10 by 24h volume"}
          </span>
        </div>
        <a
          href="https://www.geckoterminal.com/solana/pools"
          target="_blank"
          rel="noopener noreferrer"
          className={styles["attribution"]}
        >
          Data provided by CoinGecko
        </a>
      </div>

      {rows.length === 0 ? (
        loading ? (
          <SkeletonTable rows={6} label="Loading top Solana DEX pools…" />
        ) : (
          <p className={styles["empty"]}>
            Deepest Solana pool rankings are temporarily unavailable.
          </p>
        )
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th>Pool</th>
                <th>DEX</th>
                <th className={styles["num"]}>Reserve</th>
                <th className={styles["num"]}>24h Volume</th>
                <th className={styles["num"]}>24h %</th>
                <th className={styles["pressureCol"]}>Buy / Sell flow</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((pool) => {
                const reviewedSym =
                  pool.baseTokenMint !== null ? REVIEWED_BY_MINT.get(pool.baseTokenMint) : null;
                const pct = buySharePct(pool.buys24h, pool.sells24h);
                return (
                  <tr key={pool.poolAddress}>
                    <td className={styles["pairCell"]}>
                      {reviewedSym !== null && reviewedSym !== undefined ? (
                        <Link href={tokenPath(reviewedSym)} className={styles["pairLink"]}>
                          {pool.name}
                        </Link>
                      ) : (
                        <a
                          href={`https://solscan.io/account/${encodeURIComponent(pool.poolAddress)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles["pairLink"]}
                        >
                          {pool.name}
                        </a>
                      )}
                    </td>
                    <td>
                      <span className={styles["dexBadge"]}>{formatDexLabel(pool.dex)}</span>
                    </td>
                    <td className={styles["num"]}>{formatCompact(pool.reserveUsd)}</td>
                    <td className={styles["num"]}>{formatCompact(pool.volume24hUsd)}</td>
                    <td className={styles["num"]}>
                      <ChangeBadge value={pool.change24hPct} variant="arrow" />
                    </td>
                    <td className={styles["pressureCol"]}>
                      {pct === null ? (
                        <span className={styles["muted"]}>—</span>
                      ) : (
                        <div
                          className={styles["pressureWrap"]}
                          title={`${pct}% buys, ${100 - pct}% sells`}
                        >
                          <svg
                            className={styles["pressureBar"]}
                            viewBox="0 0 100 6"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                          >
                            <rect
                              x={0}
                              y={0}
                              width={pct}
                              height={6}
                              rx={2}
                              className={styles["buyFill"]}
                            />
                            <rect
                              x={pct}
                              y={0}
                              width={100 - pct}
                              height={6}
                              rx={2}
                              className={styles["sellFill"]}
                            />
                          </svg>
                          <span className={styles["pressurePct"]}>{pct}%</span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
