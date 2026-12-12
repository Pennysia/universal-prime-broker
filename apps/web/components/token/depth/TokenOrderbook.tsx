"use client";

/**
 * Dedicated full-height live L2 / Spot-depth orderbook card (`GET /api/v1/tokens/:mint/orderbook`):
 * mounts and fetches ONLY when `open` is true, polls every 4s while visible, pauses when
 * `document.hidden` or closed, renders proportional left-anchored depth bars via pure SVG `<rect>`
 * (zero inline styles), and fails closed with an explicit status message when unavailable.
 */

import { useCallback, useEffect, useState } from "react";
import { formatCompact, formatUsd } from "../../../lib/market/catalog";
import { cx } from "../../../lib/ui/cx";
import styles from "./Depth.module.css";
import type { OrderbookLevel, OrderbookResponse } from "./types";

const POLL_MS = 4_000;
const VISIBLE_LEVELS = 9;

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

function venueLabel(data: OrderbookResponse): string {
  if (data.mode === "depth") return "Spot depth";
  if (data.venue === "pacifica+phoenix") return "Pacifica + Phoenix L2";
  if (data.venue === "pacifica") return "Pacifica L2";
  if (data.venue === "phoenix") return "Phoenix L2";
  return data.venue ? `${data.venue} L2` : "L2 Orderbook";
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
}: {
  readonly level: OrderbookLevel;
  readonly maxTotal: number;
  readonly side: "ask" | "bid";
}) {
  const pct = maxTotal > 0 ? Math.min(100, Math.max(4, (level.total / maxTotal) * 100)) : 0;
  const fill = side === "ask" ? "var(--negative)" : "var(--positive)";
  return (
    <li className={styles["obRow"]}>
      <svg
        className={styles["obBarSvg"]}
        viewBox="0 0 100 22"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <rect x={0} y={0} width={pct} height={22} fill={fill} fillOpacity={0.18} />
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
  const [data, setData] = useState<OrderbookResponse | null>(initialData);
  const [loading, setLoading] = useState<boolean>(open && initialData === null);
  const [error, setError] = useState<string | null>(null);

  const fetchBook = useCallback(
    async (signal: AbortSignal) => {
      try {
        const url = `/api/v1/tokens/${encodeURIComponent(mint)}/orderbook`;
        const res = await fetch(url, { signal, headers: { accept: "application/json" } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as OrderbookResponse;
        if (signal.aborted) return;
        setData(payload);
        setError(null);
        setLoading(false);
      } catch (err: unknown) {
        if (signal.aborted) return;
        setError(err instanceof Error ? err.message : "Orderbook unavailable");
        setLoading(false);
      }
    },
    [mint],
  );

  useEffect(() => {
    if (!open || initialData !== null) return;
    let controller = new AbortController();
    setLoading(true);
    void fetchBook(controller.signal);

    const poll = () => {
      if (document.visibilityState !== "visible") return;
      controller.abort();
      controller = new AbortController();
      void fetchBook(controller.signal);
    };

    const timer = window.setInterval(poll, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [open, fetchBook, initialData]);

  if (!open) return null;

  const rawAsks = (data?.asks ?? []).slice(0, VISIBLE_LEVELS);
  const asks = [...rawAsks].reverse();
  const bids = (data?.bids ?? []).slice(0, VISIBLE_LEVELS);
  const maxAsk = asks.reduce((acc, lvl) => Math.max(lvl.total, acc), 0);
  const maxBid = bids.reduce((acc, lvl) => Math.max(lvl.total, acc), 0);
  const maxTotal = Math.max(maxAsk, maxBid, 1);
  const hasLevels = asks.length > 0 || bids.length > 0;

  return (
    <aside className={styles["obPane"]} aria-label={`${symbol} live orderbook`}>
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
                key={`a-${lvl.price}-${lvl.total}`}
                level={lvl}
                maxTotal={maxTotal}
                side="ask"
              />
            ))}
          </ul>

          <div className={styles["obSpread"]}>
            <span className={styles["obMid"]}>
              {data?.midPrice != null ? formatPriceBare(data.midPrice) : "—"}
            </span>
            <span className={styles["obSpreadBps"]}>
              {spreadSummary(rawAsks[0], bids[0], data?.spreadBps ?? null)}
            </span>
          </div>

          <ul className={cx(styles["obList"], styles["obBids"])} aria-label="Bids">
            {bids.map((lvl) => (
              <LevelRow
                key={`b-${lvl.price}-${lvl.total}`}
                level={lvl}
                maxTotal={maxTotal}
                side="bid"
              />
            ))}
          </ul>
        </>
      )}

      {data !== null ? <div className={styles["obFoot"]}>{venueLabel(data)}</div> : null}
    </aside>
  );
}
