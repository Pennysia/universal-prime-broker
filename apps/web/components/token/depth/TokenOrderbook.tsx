"use client";

/**
 * Dedicated full-height live L2 / Spot-depth orderbook card
 * (`GET /api/v1/tokens/:mint/orderbook/stream` with REST fallback):
 * mounts and streams ONLY when `open` is true, pauses when `document.hidden` or closed,
 * renders proportional left-anchored depth bars via pure SVG `<rect>` (zero inline styles),
 * animates bar width and per-row size/mid-price flashes on every live tick, and fails closed
 * with an explicit status message when unavailable.
 */

import { useEffect, useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import {
  type RowFlashToken,
  rowKey,
  useOrderbookStream,
} from "../../../lib/market/useOrderbookStream";
import { cx } from "../../../lib/ui/cx";
import styles from "./Depth.module.css";
import type { OrderbookLevel, OrderbookResponse } from "./types";

const VISIBLE_LEVELS = 9;

type BookVenueFilter =
  | "all"
  | "pacifica"
  | "phoenix"
  | "bulk"
  | "hyperliquid"
  | "aster"
  | "backpack";

const BOOK_VENUES: readonly (readonly [BookVenueFilter, string])[] = [
  ["all", "All"],
  ["pacifica", "Pacifica"],
  ["phoenix", "Phoenix"],
  ["bulk", "Bulk"],
  ["hyperliquid", "Hyperliquid"],
  ["aster", "Aster"],
  ["backpack", "Backpack"],
];

export interface TokenOrderbookProps {
  readonly mint: string;
  readonly symbol: string;
  readonly open: boolean;
  readonly initialData?: OrderbookResponse | null;
}

function formatSize(size: number): string {
  if (!Number.isFinite(size)) return "—";
  if (size >= 10_000) return formatCompact(size).replace(/^\$/, "");
  if (size >= 100) return size.toFixed(2);
  if (size >= 1) return size.toFixed(2);
  return size.toFixed(4);
}

function formatPriceBare(price: number): string {
  if (!Number.isFinite(price)) return "—";
  return formatUsd(price).replace(/^\$/, "");
}

const VENUE_NAMES: Readonly<Record<string, string>> = {
  pacifica: "Pacifica",
  phoenix: "Phoenix",
  hyperliquid: "Hyperliquid",
  bulk: "Bulk",
  aster: "Aster",
  backpack: "Backpack",
};

function venueLabel(data: OrderbookResponse): string {
  if (data.mode === "depth") return "Spot depth";
  if (!data.venue) return "L2 Orderbook";
  const parts = data.venue.split("+").map((id) => VENUE_NAMES[id] ?? id);
  return `${parts.join(" + ")} L2`;
}

function spreadSummary(
  bestAsk: OrderbookLevel | undefined,
  bestBid: OrderbookLevel | undefined,
  spreadBps: number | null,
): string {
  if (bestAsk && bestBid && bestAsk.price >= bestBid.price) {
    const diff = bestAsk.price - bestBid.price;
    const pct =
      spreadBps !== null && Number.isFinite(spreadBps)
        ? spreadBps / 100
        : bestAsk.price > 0
          ? (diff / bestAsk.price) * 100
          : null;
    const diffText = diff >= 0.01 ? `$${diff.toFixed(2)}` : formatUsd(diff);
    const pctText = pct !== null ? ` (${pct.toFixed(2)}%)` : "";
    return `Spread: ${diffText}${pctText}`;
  }
  if (spreadBps !== null && Number.isFinite(spreadBps)) {
    return `Spread: ${(spreadBps / 100).toFixed(2)}%`;
  }
  return "Spread: —";
}

function LevelRow({
  level,
  maxTotal,
  side,
  flash,
}: {
  readonly level: OrderbookLevel;
  readonly maxTotal: number;
  readonly side: "ask" | "bid";
  readonly flash: RowFlashToken | undefined;
}) {
  const pct = maxTotal > 0 ? Math.min(100, Math.max(4, (level.total / maxTotal) * 100)) : 0;
  const fill = side === "ask" ? "var(--negative)" : "var(--positive)";
  return (
    <li className={styles["obRow"]} data-side={side} data-flash={flash}>
      <svg
        className={styles["obBarSvg"]}
        viewBox="0 0 100 22"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <rect
          className={styles["obBarRect"]}
          x={0}
          y={0}
          width={pct}
          height={22}
          fill={fill}
          fillOpacity={0.18}
        />
      </svg>
      <span className={cx(styles["obPrice"], side === "ask" ? styles["obAsk"] : styles["obBid"])}>
        {formatPriceBare(level.price)}
      </span>
      <span className={styles["obSize"]}>{formatSize(level.size)}</span>
      <span className={styles["obTotal"]}>{formatSize(level.total)}</span>
    </li>
  );
}

export function TokenOrderbook({ mint, symbol, open, initialData = null }: TokenOrderbookProps) {
  const [venueFilter, setVenueFilter] = useState<BookVenueFilter>("all");
  const [l2Capable, setL2Capable] = useState<boolean>(initialData?.mode === "l2");

  const { streamUrl, pollUrl } = useMemo(() => {
    const encodedMint = encodeURIComponent(mint);
    const qs = venueFilter !== "all" ? `?venue=${encodeURIComponent(venueFilter)}` : "";
    return {
      streamUrl: `/api/v1/tokens/${encodedMint}/orderbook/stream${qs}`,
      pollUrl: `/api/v1/tokens/${encodedMint}/orderbook${qs}`,
    };
  }, [mint, venueFilter]);

  const skipNetwork = initialData !== null && venueFilter === "all";
  const { data, loading, error, live, diff } = useOrderbookStream<OrderbookResponse>({
    streamUrl,
    pollUrl,
    open,
    initialData: skipNetwork ? initialData : null,
    skipNetwork,
  });

  useEffect(() => {
    if (data?.mode === "l2") setL2Capable(true);
  }, [data?.mode]);

  if (!open) return null;

  const rawAsks = (data?.asks ?? []).slice(0, VISIBLE_LEVELS);
  const asks = [...rawAsks].reverse();
  const bids = (data?.bids ?? []).slice(0, VISIBLE_LEVELS);
  const maxAsk = asks.reduce((acc, lvl) => Math.max(lvl.total, acc), 0);
  const maxBid = bids.reduce((acc, lvl) => Math.max(lvl.total, acc), 0);
  const maxTotal = Math.max(maxAsk, maxBid, 1);
  const hasLevels = asks.length > 0 || bids.length > 0;
  const showVenueBar = l2Capable || data?.mode === "l2" || venueFilter !== "all";

  return (
    <aside className={styles["obPane"]} aria-label={`${symbol} live orderbook`}>
      {showVenueBar ? (
        <fieldset className={styles["obVenueBar"]} aria-label="Orderbook venue">
          {BOOK_VENUES.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={cx(styles["obVenueBtn"], venueFilter === key && styles["obVenueBtnOn"])}
              aria-pressed={venueFilter === key}
              onClick={() => setVenueFilter(key)}
            >
              {label}
            </button>
          ))}
        </fieldset>
      ) : null}

      <div className={styles["obCols"]} aria-hidden="true">
        <span>Price</span>
        <span className={styles["obEnd"]}>Amount {symbol}</span>
        <span className={styles["obEnd"]}>Total {symbol}</span>
      </div>

      {loading ? (
        <div className={styles["obEmpty"]} role="status">
          Loading {symbol} orderbook…
        </div>
      ) : error !== null ? (
        <div className={styles["obEmpty"]} role="status">
          <span>Orderbook unavailable</span>
          <span className={styles["emptyReason"]}>{error}</span>
        </div>
      ) : !hasLevels ? (
        <div className={styles["obEmpty"]} role="status">
          <span>No live orderbook for {symbol}</span>
          {data?.reason ? <span className={styles["emptyReason"]}>{data.reason}</span> : null}
        </div>
      ) : (
        <>
          <ul className={cx(styles["obList"], styles["obAsks"])} aria-label="Asks">
            {asks.map((lvl) => (
              <LevelRow
                key={`a-${lvl.price}`}
                level={lvl}
                maxTotal={maxTotal}
                side="ask"
                flash={diff.rowFlash.get(rowKey("ask", lvl.price))}
              />
            ))}
          </ul>

          <div className={styles["obSpread"]}>
            <span className={styles["obMid"]} data-tick={diff.midTick ?? undefined}>
              {data?.midPrice != null ? formatPriceBare(data.midPrice) : "—"}
            </span>
            <span className={styles["obSpreadBps"]}>
              {spreadSummary(rawAsks[0], bids[0], data?.spreadBps ?? null)}
            </span>
          </div>

          <ul className={cx(styles["obList"], styles["obBids"])} aria-label="Bids">
            {bids.map((lvl) => (
              <LevelRow
                key={`b-${lvl.price}`}
                level={lvl}
                maxTotal={maxTotal}
                side="bid"
                flash={diff.rowFlash.get(rowKey("bid", lvl.price))}
              />
            ))}
          </ul>
        </>
      )}

      {data !== null ? (
        <div className={styles["obFoot"]}>
          {live ? <span className={styles["obLiveDot"]} aria-hidden="true" /> : null}
          <span>{venueLabel(data)}</span>
        </div>
      ) : null}
    </aside>
  );
}
