"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { shortAddress, txUrl } from "../../lib/ui/links";
import { formatTimeAgo } from "../token/depth/types";
import { ExternalLink } from "../ui/ExternalLink";
import { SkeletonTable } from "../ui/Skeleton";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./ExploreTransactions.module.css";
import { ExploreTransactionsToolbar } from "./ExploreTransactionsToolbar";
import {
  ALL_TOP_COUNT,
  fetchTradesForToken,
  type LiveSwapRow,
  type MinSizeFilter,
  mergeSwapBatches,
  type SideFilter,
  selectQuickTokens,
  summarizeSwaps,
} from "./explore-transactions";

export type { LiveSwapRow } from "./explore-transactions";

export interface ExploreTransactionsTabProps {
  readonly tokens: readonly EnrichedToken[];
  readonly initialRows?: readonly LiveSwapRow[];
  readonly nowMs?: number;
}

/**
 * Live on-chain Solana swap transactions tab on `/explore`, fed by `/api/v1/tokens/:mint/trades`
 * (GeckoTerminal live pool swaps). Mounts directly into Explore's flex flow so toolbar and stat
 * spacing match Explore tokens identically.
 */
export function ExploreTransactionsTab({
  tokens,
  initialRows,
  nowMs,
}: ExploreTransactionsTabProps) {
  const quickTokens = useMemo(() => selectQuickTokens(tokens), [tokens]);
  const tokenOptions = useMemo(
    () => [
      { id: "all", label: "All top" },
      ...quickTokens.map((t) => ({ id: t.mint, label: t.symbol })),
    ],
    [quickTokens],
  );
  const [selectedMint, setSelectedMint] = useState<string>("all");
  const [side, setSide] = useState<SideFilter>("all");
  const [minUsd, setMinUsd] = useState<MinSizeFilter>(0);
  const [rows, setRows] = useState<readonly LiveSwapRow[]>(initialRows ?? []);
  const [observedAt, setObservedAt] = useState<number>(nowMs ?? 0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    initialRows !== undefined ? "ready" : "loading",
  );
  const [reloadTick, setReloadTick] = useState(0);

  const load = useCallback(
    async (signal: AbortSignal) => {
      const targets =
        selectedMint === "all"
          ? quickTokens.slice(0, ALL_TOP_COUNT)
          : quickTokens.filter((t) => t.mint === selectedMint);
      if (targets.length === 0) {
        setRows([]);
        setStatus("ready");
        return;
      }
      setStatus("loading");
      const results = await Promise.all(targets.map((t) => fetchTradesForToken(t, signal)));
      if (signal.aborted) return;

      const valid = results.filter((r): r is NonNullable<typeof r> => r !== null);
      if (valid.length === 0) {
        setRows([]);
        setStatus("error");
        return;
      }
      const merged = mergeSwapBatches(valid);
      setRows(merged.rows);
      setObservedAt(merged.observedAt > 0 ? merged.observedAt : Date.now());
      setStatus("ready");
    },
    [quickTokens, selectedMint],
  );

  useEffect(() => {
    if (initialRows !== undefined && reloadTick === 0) return;
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [initialRows, load, reloadTick]);

  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        if (side !== "all" && r.side !== side) return false;
        if (minUsd > 0 && (r.volumeUsd === null || r.volumeUsd < minUsd)) return false;
        return true;
      }),
    [rows, side, minUsd],
  );

  const stats = useMemo(() => summarizeSwaps(filtered), [filtered]);
  const referenceNow = nowMs ?? observedAt;

  return (
    <>
      <ExploreTransactionsToolbar
        tokenOptions={tokenOptions}
        selectedMint={selectedMint}
        side={side}
        minUsd={minUsd}
        loading={status === "loading"}
        onSelectMint={setSelectedMint}
        onSelectSide={setSide}
        onSelectMinUsd={setMinUsd}
        onRefresh={() => setReloadTick((n) => n + 1)}
      />

      <dl className={styles["summary"]} aria-label="Transaction tape summary">
        <div className={styles["stat"]}>
          <dt>Swaps</dt>
          <dd>{stats.count}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Tape volume</dt>
          <dd>{stats.volume > 0 ? formatCompact(stats.volume) : "—"}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Buy share</dt>
          <dd
            className={stats.buyPct !== null && stats.buyPct >= 50 ? styles["pos"] : styles["neg"]}
          >
            {stats.buyPct !== null ? `${stats.buyPct}%` : "—"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Largest swap</dt>
          <dd>{stats.largest > 0 ? formatUsd(stats.largest) : "—"}</dd>
        </div>
      </dl>

      <section className={styles["tableFrame"]} aria-label="Live Solana transactions">
        {status === "loading" ? (
          <SkeletonTable rows={8} label="Loading live Solana swaps…" />
        ) : status === "error" ? (
          <div className={styles["stateBox"]} role="alert">
            <span>Could not load recent on-chain swaps right now.</span>
            <button
              type="button"
              className={styles["refreshBtn"]}
              onClick={() => setReloadTick((n) => n + 1)}
            >
              Try again
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className={styles["stateBox"]}>
            No swaps match the active filters. Try lowering the size threshold or switching tokens.
          </div>
        ) : (
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col">Side</th>
                <th scope="col" className={styles["num"]}>
                  Volume
                </th>
                <th scope="col" className={styles["num"]}>
                  Price
                </th>
                <th scope="col" className={styles["num"]}>
                  Time
                </th>
                <th scope="col" className={styles["num"]}>
                  Tx
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const iso = Number.isFinite(row.blockTime)
                  ? new Date(row.blockTime).toISOString()
                  : undefined;
                return (
                  <tr key={`${row.txHash}-${row.mint}-${row.side}-${row.volumeUsd}`}>
                    <td>
                      <Link href={tokenPath(row.symbol)} className={styles["tokenCell"]}>
                        <TokenLogo
                          url={row.logoUrl}
                          mint={row.mint}
                          symbol={row.symbol}
                          size={22}
                        />
                        <span>{row.symbol}</span>
                        <span className={styles["tokenName"]}>{row.tokenName}</span>
                      </Link>
                    </td>
                    <td>
                      <span className={row.side === "buy" ? styles["sideBuy"] : styles["sideSell"]}>
                        {row.side === "buy" ? "Buy" : "Sell"}
                      </span>
                    </td>
                    <td className={styles["num"]}>{formatUsd(row.volumeUsd)}</td>
                    <td className={styles["num"]}>{formatUsd(row.priceUsd)}</td>
                    <td className={styles["num"]}>
                      <time dateTime={iso} title={iso} className={styles["mutedMono"]}>
                        {referenceNow > 0 ? formatTimeAgo(row.blockTime, referenceNow) : "—"}
                      </time>
                    </td>
                    <td className={styles["num"]}>
                      <ExternalLink
                        href={txUrl(row.txHash)}
                        title={`Inspect ${row.txHash} on Solscan`}
                      >
                        {shortAddress(row.txHash)} ↗
                      </ExternalLink>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
