"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./Markets.module.css";
import {
  formatCompactDecimalUsd,
  formatDecimalUsd,
  formatFundingBps,
  formatTakerFeeBps,
  perpTokenTradeTarget,
  venueLabel,
} from "./markets-model";
import basisStyles from "./PerpsBasis.module.css";
import { type MatchedCexTicker, resolveMarketCexEdge } from "./perps-cex-edge";
import {
  formatBasisSpreadBps,
  formatCexUsdPrice,
  formatFundingEdgeLabel,
  formatSignedBps24h,
  formatSignedPct,
} from "./perps-cex-format";
import type { PerpsCexEdge, PerpsMarket } from "./types";

function fundingTone(bps: number | null): string | undefined {
  if (bps === null || !Number.isFinite(bps) || Math.round(bps * 100) === 0) return undefined;
  return bps > 0 ? styles["positive"] : styles["negative"];
}

function edgeToneClass(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps) || Math.abs(bps) < 0.05) {
    return basisStyles["edgeNeutral"] ?? "";
  }
  return bps > 0 ? (basisStyles["edgePositive"] ?? "") : (basisStyles["edgeNegative"] ?? "");
}

function CexEdgeCell({ edge }: { readonly edge: PerpsCexEdge | null }) {
  const label = edge !== null ? formatFundingEdgeLabel(edge) : null;
  if (edge === null || label === null) return <span>{DASH}</span>;

  return (
    <span className={basisStyles["edgeCell"]}>
      <span className={cx(basisStyles["edgePill"], edgeToneClass(edge.fundingEdge24hBps))}>
        {label}
      </span>
      <span className={basisStyles["edgePopover"]} role="tooltip">
        <span className={basisStyles["popoverTitle"]}>
          {edge.cexSymbol} · {edge.cexMarket}
        </span>
        <span className={basisStyles["popoverRow"]}>
          <span className={basisStyles["popoverLabel"]}>Onchain (24h)</span>
          <span>{formatSignedBps24h(edge.onchainFundingRate24hBps)}</span>
        </span>
        <span className={basisStyles["popoverRow"]}>
          <span className={basisStyles["popoverLabel"]}>{edge.exchangeLabel} (24h)</span>
          <span>{formatSignedBps24h(edge.cexFundingRate24hBps)}</span>
        </span>
        <span className={basisStyles["popoverRow"]}>
          <span className={basisStyles["popoverLabel"]}>Basis vs CEX</span>
          <span>{formatBasisSpreadBps(edge.basisSpreadBps)}</span>
        </span>
        <span className={basisStyles["popoverRow"]}>
          <span className={basisStyles["popoverLabel"]}>CEX price / spread</span>
          <span>
            {formatCexUsdPrice(edge.cexPriceUsd)} · {formatSignedPct(edge.cexSpreadPct, 2)}
          </span>
        </span>
        <span className={basisStyles["popoverRow"]}>
          <span className={basisStyles["popoverLabel"]}>CEX 24h Vol / OI</span>
          <span>
            {formatCompact(edge.cexVolume24hUsd)} / {formatCompact(edge.cexOpenInterestUsd)}
          </span>
        </span>
      </span>
    </span>
  );
}

export interface PerpsMarketTableProps {
  readonly symbol: string;
  readonly rows: readonly PerpsMarket[];
  readonly onPreview: (symbol: string) => void;
  readonly cexMap?: ReadonlyMap<string, MatchedCexTicker>;
  readonly nowMs?: number;
}

const EMPTY_CEX_MAP: ReadonlyMap<string, MatchedCexTicker> = new Map();

export function PerpsMarketTable({
  symbol,
  rows,
  onPreview,
  cexMap = EMPTY_CEX_MAP,
  nowMs,
}: PerpsMarketTableProps) {
  const tradeTarget = perpTokenTradeTarget(symbol, 5);
  const effectiveNow = nowMs ?? rows[0]?.observedAt ?? Date.now();

  return (
    <div className={styles["symbolSection"]}>
      <div className={styles["symbolSectionHead"]}>
        <h2 className={styles["symbolTitle"]}>
          <span>{symbol}-PERP</span>
          <span className={styles["countPill"]}>
            {rows.length} {rows.length === 1 ? "venue" : "venues"}
          </span>
        </h2>
        <div className={styles["symbolActions"]}>
          {tradeTarget !== null ? (
            <Link href={tradeTarget.href} className={styles["symbolActionLink"]}>
              Trade on /t/{tradeTarget.tokenSymbol} →
            </Link>
          ) : null}
          <button
            type="button"
            className={styles["symbolAction"]}
            onClick={() => onPreview(symbol)}
          >
            Preview {symbol}
          </button>
        </div>
      </div>
      <div className={styles["tableWrap"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Venue</th>
              <th scope="col" className={styles["num"]}>
                Mark price
              </th>
              <th scope="col" className={styles["num"]}>
                Index price
              </th>
              <th scope="col" className={styles["num"]}>
                Funding (1h)
              </th>
              <th scope="col" className={styles["num"]}>
                vs CEX Funding Edge
              </th>
              <th scope="col" className={styles["num"]}>
                Open interest
              </th>
              <th scope="col" className={styles["num"]}>
                Max lev.
              </th>
              <th scope="col" className={styles["num"]}>
                Taker fee
              </th>
              <th scope="col" className={styles["num"]}>
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((market) => {
              const edge = resolveMarketCexEdge(market, cexMap, effectiveNow);
              return (
                <tr key={`${market.symbol}-${market.venue}`}>
                  <td className={styles["venueName"]}>{venueLabel(market.venue)}</td>
                  <td className={styles["num"]}>{formatDecimalUsd(market.markPriceUsd)}</td>
                  <td className={styles["num"]}>{formatDecimalUsd(market.indexPriceUsd)}</td>
                  <td className={cx(styles["num"], fundingTone(market.fundingRateHourlyBps))}>
                    {formatFundingBps(market.fundingRateHourlyBps)}
                  </td>
                  <td className={styles["num"]}>
                    <CexEdgeCell edge={edge} />
                  </td>
                  <td className={styles["num"]}>
                    {formatCompactDecimalUsd(market.openInterestUsd)}
                  </td>
                  <td className={styles["num"]}>{market.maxLeverage}x</td>
                  <td className={styles["num"]}>{formatTakerFeeBps(market.takerFeeBps)}</td>
                  <td className={styles["num"]}>
                    <button
                      type="button"
                      className={basisStyles["previewBtn"]}
                      onClick={() => onPreview(symbol)}
                    >
                      Preview Trade
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
