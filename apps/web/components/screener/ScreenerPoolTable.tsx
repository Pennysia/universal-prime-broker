"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import Link from "next/link";
import { Fragment, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { fetchTokenIntelCached, type TokenIntelPayload } from "../../lib/market/token-intel";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { ChangeBadge } from "../visuals/Change";
import { evaluatePoolWithIntel, profileLabel, verdictLabel } from "./decision-log";
import styles from "./Screener.module.css";
import { ScreenerRiskDrawer } from "./ScreenerRiskDrawer";
import type { ScreenedPoolWire, ScreenerSignalWire } from "./screener-types";

export interface ScreenerPoolTableProps {
  readonly pools: readonly ScreenedPoolWire[];
  readonly loading: boolean;
  readonly fetchFn?: typeof fetch;
  readonly intelByMint?: Readonly<Record<string, TokenIntelPayload | null>>;
  readonly loggedRiskPools?: ReadonlySet<string>;
  readonly onRiskChecked?: (
    pool: ScreenedPoolWire,
    intel: TokenIntelPayload | null,
    evaluation: ScreenerEvaluation,
  ) => void;
}

function signalClass(tone: ScreenerSignalWire["tone"]): string {
  if (tone === "positive") return styles["sigPositive"] ?? "";
  if (tone === "negative") return styles["sigNegative"] ?? "";
  if (tone === "warn") return styles["sigWarn"] ?? "";
  return styles["sigNeutral"] ?? "";
}

function verdictClass(v: ScreenerEvaluation["verdict"]): string {
  if (v === "actionable") return styles["verdictActionable"] ?? "";
  if (v === "watch") return styles["verdictWatch"] ?? "";
  return styles["verdictAvoid"] ?? "";
}

const NUM_HEADERS = ["Price", "1h", "24h", "24h Vol", "Liquidity", "Vol/Liq", "Age"] as const;

function formatAge(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${hours.toFixed(0)}h`;
  return `${Math.round(hours / 24)}d`;
}

/** Screened Solana DEX pools table with Pennysia score/verdict & lazy Risk drawer. */
export function ScreenerPoolTable({
  pools,
  loading,
  fetchFn = fetch,
  intelByMint: controlledIntel,
  loggedRiskPools,
  onRiskChecked,
}: ScreenerPoolTableProps) {
  const [expandedPool, setExpandedPool] = useState<string | null>(null);
  const [localIntel, setLocalIntel] = useState<Readonly<Record<string, TokenIntelPayload | null>>>(
    {},
  );
  const [loadingMints, setLoadingMints] = useState<ReadonlySet<string>>(() => new Set());
  const intelByMint = controlledIntel ?? localIntel;

  const toggleInspect = (pool: ScreenedPoolWire) => {
    if (expandedPool === pool.poolAddress) {
      setExpandedPool(null);
      return;
    }
    setExpandedPool(pool.poolAddress);
    const mint = pool.baseTokenMint;
    if (mint === null) return;
    const cached = intelByMint[mint];
    if (cached !== undefined && cached !== null && cached.reason === null) {
      if (!loggedRiskPools?.has(pool.poolAddress)) {
        onRiskChecked?.(pool, cached, evaluatePoolWithIntel(pool, cached));
      }
      return;
    }
    if (loadingMints.has(mint)) return;
    setLoadingMints((prev) => new Set(prev).add(mint));
    void fetchTokenIntelCached(mint, fetchFn, { deep: true }).then((payload) => {
      if (controlledIntel === undefined) {
        setLocalIntel((prev) => ({ ...prev, [mint]: payload }));
      }
      setLoadingMints((prev) => {
        if (!prev.has(mint)) return prev;
        const next = new Set(prev);
        next.delete(mint);
        return next;
      });
      onRiskChecked?.(pool, payload, evaluatePoolWithIntel(pool, payload));
    });
  };

  if (pools.length === 0) {
    return (
      <div className={styles["tableCard"]}>
        <p className={styles["emptyBox"]}>
          {loading
            ? "Screening live Solana DEX pools via CoinGecko Pro…"
            : "No Solana pools match these filters right now. Try broadening liquidity or FDV."}
        </p>
      </div>
    );
  }

  return (
    <div className={styles["tableCard"]}>
      <div className={styles["tableScroll"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Pool</th>
              <th scope="col" title="Computed by Pennysia — not a CoinGecko field">
                Score
              </th>
              <th scope="col">DEX</th>
              {NUM_HEADERS.map((label) => (
                <th key={label} scope="col" className={styles["num"]}>
                  {label}
                </th>
              ))}
              <th scope="col">Buy Flow</th>
              <th scope="col">Signals</th>
              <th scope="col" className={styles["num"]}>
                <span className={styles["srOnly"]}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pools.map((pool) => {
              const tradeKey = pool.reviewedSymbol ?? pool.baseTokenMint;
              const tradeHref = tradeKey !== null ? tokenPath(tradeKey) : null;
              const isOpen = expandedPool === pool.poolAddress;
              const intel =
                pool.baseTokenMint !== null ? (intelByMint[pool.baseTokenMint] ?? null) : null;
              const isLoadingIntel =
                pool.baseTokenMint !== null && loadingMints.has(pool.baseTokenMint);
              const evaluation = evaluatePoolWithIntel(pool, intel);
              const buyPct = pool.buyPressurePct;

              return (
                <Fragment key={pool.poolAddress}>
                  <tr>
                    <td>
                      <div className={styles["pairCell"]}>
                        {tradeHref !== null ? (
                          <Link href={tradeHref} className={styles["pairLink"]}>
                            {pool.name}
                          </Link>
                        ) : (
                          <span className={styles["pairLink"]}>{pool.name}</span>
                        )}
                        <span className={styles["subMeta"]}>
                          {pool.reviewedSymbol !== null
                            ? `${pool.reviewedSymbol} · ${profileLabel(evaluation.assetProfile)}`
                            : pool.baseTokenMint !== null
                              ? `${shortAddress(pool.baseTokenMint)} · Long-tail`
                              : shortAddress(pool.poolAddress)}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className={styles["verdictCell"]}>
                        <span
                          className={cx(styles["verdictPill"], verdictClass(evaluation.verdict))}
                          title={evaluation.summary}
                        >
                          {verdictLabel(evaluation.verdict)} · {evaluation.score}
                        </span>
                        {evaluation.hardGateFailed ? (
                          <span className={styles["gateFailTag"]}>Gate fail</span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <span className={styles["dexTag"]}>
                        {pool.dex ? pool.dex.replace(/[-_]+/g, " ") : "—"}
                      </span>
                    </td>
                    <td className={styles["num"]}>{formatUsd(pool.priceUsd)}</td>
                    <td className={styles["num"]}>
                      <ChangeBadge value={pool.change1hPct} variant="arrow" />
                    </td>
                    <td className={styles["num"]}>
                      <ChangeBadge value={pool.change24hPct} variant="arrow" />
                    </td>
                    <td className={styles["num"]}>{formatCompact(pool.volume24hUsd)}</td>
                    <td className={styles["num"]}>{formatCompact(pool.reserveUsd)}</td>
                    <td className={styles["num"]}>
                      {pool.turnoverRatio !== null ? `${pool.turnoverRatio.toFixed(2)}x` : "—"}
                    </td>
                    <td className={styles["num"]}>{formatAge(pool.ageHours)}</td>
                    <td>
                      {buyPct === null ? (
                        <span className={styles["subMeta"]}>—</span>
                      ) : (
                        <span
                          className={styles["flowWrap"]}
                          title={`${buyPct.toFixed(0)}% buys / ${(100 - buyPct).toFixed(0)}% sells`}
                        >
                          <svg
                            className={styles["flowSvg"]}
                            viewBox="0 0 100 6"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                          >
                            <rect
                              x={0}
                              y={0}
                              width={buyPct}
                              height={6}
                              rx={2}
                              className={styles["buyFill"]}
                            />
                            <rect
                              x={buyPct}
                              y={0}
                              width={100 - buyPct}
                              height={6}
                              rx={2}
                              className={styles["sellFill"]}
                            />
                          </svg>
                          <span>{buyPct.toFixed(0)}%</span>
                        </span>
                      )}
                    </td>
                    <td>
                      <div className={styles["signalsCell"]}>
                        {pool.signals.length === 0 ? (
                          <span className={styles["subMeta"]}>—</span>
                        ) : (
                          pool.signals.slice(0, 2).map((sig) => (
                            <span
                              key={sig.code}
                              className={cx(styles["sigPill"], signalClass(sig.tone))}
                            >
                              {sig.label}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className={styles["num"]}>
                      <div className={styles["actionsCell"]}>
                        {pool.baseTokenMint !== null ? (
                          <button
                            type="button"
                            className={styles["inspectBtn"]}
                            aria-expanded={isOpen}
                            onClick={() => toggleInspect(pool)}
                          >
                            {isOpen ? "Hide risk" : "Risk"}
                          </button>
                        ) : null}
                        {tradeHref !== null ? (
                          <Link href={tradeHref} className={styles["tradeLink"]}>
                            Trade →
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>

                  {isOpen ? (
                    <tr>
                      <td colSpan={13} className={styles["drawerCell"]}>
                        <ScreenerRiskDrawer
                          loading={isLoadingIntel}
                          intel={intel}
                          evaluation={evaluation}
                          tradeHref={tradeHref}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
