"use client";

import { DASH } from "@upb/core/format";
import { useMemo, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./DerivativesMacroStrip.module.css";
import { venueLabel } from "./markets-model";
import {
  cexFunding24hFromPct,
  computeClientCexEdge,
  indexCexBenchmarks,
  matchCexTickerAsset,
  normalizeCanonicalAsset,
} from "./perps-cex-edge";
import {
  formatBasisSpreadBps,
  formatCexUsdPrice,
  formatFundingEdgeLabel,
  formatSignedBps24h,
  formatSignedPct,
} from "./perps-cex-format";
import type { DerivativesTickerRow, PerpsCexEdge, PerpsMarket, PerpsVenueId } from "./types";

interface MatrixRow {
  readonly ticker: DerivativesTickerRow;
  readonly matchedSymbol: string | null;
  readonly bestVenue: PerpsVenueId | null;
  readonly bestEdge: PerpsCexEdge | null;
  readonly funding24hBps: number | null;
}

export interface DerivativesContractsMatrixProps {
  readonly tickers: readonly DerivativesTickerRow[];
  readonly observedAt: number | null;
  readonly marketsBySymbol?: Readonly<Record<string, readonly PerpsMarket[]>>;
  readonly onPreview?: (symbol: string) => void;
  readonly nowMs: number;
}

function buildOnchainIndex(
  marketsBySymbol: Readonly<Record<string, readonly PerpsMarket[]>> | undefined,
): ReadonlyMap<string, { readonly symbol: string; readonly markets: readonly PerpsMarket[] }> {
  const byCanonical = new Map<
    string,
    { readonly symbol: string; readonly markets: readonly PerpsMarket[] }
  >();
  if (marketsBySymbol === undefined) return byCanonical;
  for (const [symbol, rows] of Object.entries(marketsBySymbol)) {
    if (rows.length === 0) continue;
    const asset = normalizeCanonicalAsset(symbol);
    if (asset !== null && !byCanonical.has(asset.canonical)) {
      byCanonical.set(asset.canonical, { symbol, markets: rows });
    }
  }
  return byCanonical;
}

function edgeToneClass(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps) || Math.abs(bps) < 0.05) {
    return styles["edgeNeutral"] ?? "";
  }
  return bps > 0 ? (styles["edgePositive"] ?? "") : (styles["edgeNegative"] ?? "");
}

/** Full 40-contract CoinGecko CEX perpetuals matrix with vs-CEX funding edge and 1-click Preview Trade. */
export function DerivativesContractsMatrix({
  tickers,
  observedAt,
  marketsBySymbol,
  onPreview,
  nowMs,
}: DerivativesContractsMatrixProps) {
  const [filterMode, setFilterMode] = useState<"all" | "matched">("all");

  const matrixRows = useMemo<readonly MatrixRow[]>(() => {
    const onchainByCanonical = buildOnchainIndex(marketsBySymbol);
    return tickers.map((ticker) => {
      const funding24hBps = cexFunding24hFromPct(ticker.fundingRatePct);
      const parsed = matchCexTickerAsset(ticker);
      const onchain = parsed !== null ? onchainByCanonical.get(parsed.asset.canonical) : undefined;
      if (onchain === undefined || observedAt === null) {
        return { ticker, matchedSymbol: null, bestVenue: null, bestEdge: null, funding24hBps };
      }
      const singleMap = indexCexBenchmarks([ticker], observedAt, nowMs);
      let bestEdge: PerpsCexEdge | null = null;
      let bestVenue: PerpsVenueId | null = null;
      for (const m of onchain.markets) {
        const edge = computeClientCexEdge(m, singleMap, nowMs);
        if (edge === null) continue;
        if (
          bestEdge === null ||
          (edge.fundingEdge24hBps ?? Number.NEGATIVE_INFINITY) >
            (bestEdge.fundingEdge24hBps ?? Number.NEGATIVE_INFINITY)
        ) {
          bestEdge = edge;
          bestVenue = m.venue;
        }
      }
      return { ticker, matchedSymbol: onchain.symbol, bestVenue, bestEdge, funding24hBps };
    });
  }, [tickers, observedAt, marketsBySymbol, nowMs]);

  const matchedCount = useMemo(
    () => matrixRows.filter((row) => row.matchedSymbol !== null).length,
    [matrixRows],
  );
  const visibleRows =
    filterMode === "matched" && matchedCount > 0
      ? matrixRows.filter((row) => row.matchedSymbol !== null)
      : matrixRows;

  return (
    <div className={styles["subSection"]}>
      <div className={styles["subHead"]}>
        <span className={styles["subLabel"]}>
          All {tickers.length} global perpetual contracts by OI
        </span>
        {matchedCount > 0 ? (
          <fieldset className={styles["filterTabs"]}>
            <legend className={styles["srOnly"]}>Contract filter</legend>
            <button
              type="button"
              className={cx(styles["filterBtn"], filterMode === "all" && styles["filterBtnActive"])}
              aria-pressed={filterMode === "all"}
              onClick={() => setFilterMode("all")}
            >
              All ({tickers.length})
            </button>
            <button
              type="button"
              className={cx(
                styles["filterBtn"],
                filterMode === "matched" && styles["filterBtnActive"],
              )}
              aria-pressed={filterMode === "matched"}
              onClick={() => setFilterMode("matched")}
            >
              Matched on Pennysia ({matchedCount})
            </button>
          </fieldset>
        ) : null}
      </div>

      <div className={styles["matrixWrap"]}>
        <table className={styles["matrixTable"]}>
          <thead>
            <tr>
              <th scope="col">Contract</th>
              <th scope="col" className={styles["num"]}>
                Price
              </th>
              <th scope="col" className={styles["num"]}>
                CEX Funding (24h)
              </th>
              <th scope="col" className={styles["num"]}>
                Basis / Spread
              </th>
              <th scope="col" className={styles["num"]}>
                24h Vol / OI
              </th>
              <th scope="col">vs CEX Funding Edge</th>
              {onPreview !== undefined ? <th scope="col">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map(({ ticker, matchedSymbol, bestVenue, bestEdge, funding24hBps }) => {
              const edgeText = bestEdge !== null ? formatFundingEdgeLabel(bestEdge) : null;
              const detailTitle =
                bestEdge !== null && bestVenue !== null
                  ? `${venueLabel(bestVenue)} vs ${bestEdge.cexSymbol} (${bestEdge.cexMarket}) · Onchain ${formatSignedBps24h(bestEdge.onchainFundingRate24hBps)} vs CEX ${formatSignedBps24h(bestEdge.cexFundingRate24hBps)} · Basis spread ${formatBasisSpreadBps(bestEdge.basisSpreadBps)}`
                  : undefined;
              return (
                <tr key={`${ticker.market}-${ticker.symbol}`}>
                  <td>
                    <div className={styles["contractCell"]}>
                      <span className={styles["contractSym"]}>{ticker.symbol}</span>
                      <span className={styles["contractSub"]}>
                        {ticker.market}
                        {ticker.indexId !== null ? ` · ${ticker.indexId}` : ""}
                      </span>
                    </div>
                  </td>
                  <td className={styles["num"]}>{formatCexUsdPrice(ticker.priceUsd)}</td>
                  <td
                    className={cx(
                      styles["num"],
                      funding24hBps !== null && funding24hBps > 0
                        ? styles["positive"]
                        : funding24hBps !== null && funding24hBps < 0
                          ? styles["negative"]
                          : undefined,
                    )}
                  >
                    {formatSignedBps24h(funding24hBps)}
                  </td>
                  <td className={styles["num"]}>
                    <span>{formatSignedPct(ticker.basisPct, 2)}</span>{" "}
                    <span className={styles["muted"]}>
                      / {formatSignedPct(ticker.spreadPct, 2)}
                    </span>
                  </td>
                  <td className={styles["num"]}>
                    <span>{formatCompact(ticker.volume24hUsd)}</span>{" "}
                    <span className={styles["muted"]}>
                      / {formatCompact(ticker.openInterestUsd)}
                    </span>
                  </td>
                  <td>
                    {edgeText !== null && bestEdge !== null ? (
                      <span
                        className={cx(
                          styles["edgeBadge"],
                          edgeToneClass(bestEdge.fundingEdge24hBps),
                        )}
                        title={detailTitle}
                      >
                        {edgeText}
                      </span>
                    ) : (
                      <span className={styles["muted"]}>{DASH}</span>
                    )}
                  </td>
                  {onPreview !== undefined ? (
                    <td>
                      {matchedSymbol !== null ? (
                        <button
                          type="button"
                          className={styles["previewBtn"]}
                          onClick={() => onPreview(matchedSymbol)}
                        >
                          Preview Trade
                        </button>
                      ) : (
                        <span className={styles["muted"]}>{DASH}</span>
                      )}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
