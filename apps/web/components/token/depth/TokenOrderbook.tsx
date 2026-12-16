"use client";

/**
 * Full-height live multi-venue L2 / Spot-depth orderbook card for `/t/[symbol]`:
 * - Multi-select venue toggle across all 9 L2 perp venues (instant client-side filtering)
 * - Per-level venue attribution badges, crossed-spread & net-of-fee arb-edge pill
 * - Pure SVG depth bars & Bid/Ask imbalance ratio bar (zero inline styles)
 * - Click-a-level quick fill for side/amount and venue health/latency footer
 */
import { useEffect, useMemo, useState } from "react";
import {
  type RowFlashToken,
  rowKey,
  useOrderbookStream,
} from "../../../lib/market/useOrderbookStream";
import { cx } from "../../../lib/ui/cx";
import styles from "./Depth.module.css";
import { OrderbookImbalanceBar, OrderbookVenueBar } from "./OrderbookChrome";
import {
  type BookVenueId,
  bidImbalancePct,
  filterBookSide,
  formatBookPriceBare,
  formatBookSize,
  formatBookSpreadSummary,
  formatBookVenueLabel,
  summarizeVenueHealth,
  VENUE_NAME_MAP,
  VENUE_SHORT_MAP,
} from "./orderbook-view";
import type { OrderbookLevel, OrderbookResponse } from "./types";

const VISIBLE_LEVELS = 9;

export interface TokenOrderbookProps {
  readonly mint: string;
  readonly symbol: string;
  readonly open: boolean;
  readonly initialData?: OrderbookResponse | null;
  readonly onPickLevel?: (side: "buy" | "sell", price: number, size: number) => void;
}

function LevelRow({
  level,
  maxTotal,
  side,
  flash,
  showVenueTag,
  onPick,
}: {
  readonly level: OrderbookLevel;
  readonly maxTotal: number;
  readonly side: "ask" | "bid";
  readonly flash: RowFlashToken | undefined;
  readonly showVenueTag: boolean;
  readonly onPick?: (() => void) | undefined;
}) {
  const pct = maxTotal > 0 ? Math.min(100, Math.max(4, (level.total / maxTotal) * 100)) : 0;
  const fill = side === "ask" ? "var(--negative)" : "var(--positive)";
  const vShort = showVenueTag && level.venue ? (VENUE_SHORT_MAP[level.venue] ?? level.venue) : null;
  const vFull = level.venue ? (VENUE_NAME_MAP[level.venue] ?? level.venue) : undefined;
  return (
    <li
      className={cx(styles["obRow"], onPick && styles["obRowPick"])}
      data-side={side}
      data-flash={flash}
    >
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
        {onPick ? (
          <button type="button" className={styles["obPriceBtn"]} onClick={onPick}>
            {formatBookPriceBare(level.price)}
          </button>
        ) : (
          formatBookPriceBare(level.price)
        )}
        {vShort !== null ? (
          <span className={styles["obVenueTag"]} title={vFull}>
            {vShort}
          </span>
        ) : null}
      </span>
      <span className={styles["obSize"]}>{formatBookSize(level.size)}</span>
      <span className={styles["obTotal"]}>{formatBookSize(level.total)}</span>
    </li>
  );
}

export function TokenOrderbook({
  mint,
  symbol,
  open,
  initialData = null,
  onPickLevel,
}: TokenOrderbookProps) {
  const [selectedVenues, setSelectedVenues] = useState<ReadonlySet<BookVenueId>>(() => new Set());
  const [l2Capable, setL2Capable] = useState<boolean>(initialData?.mode === "l2");

  const singleVenue = selectedVenues.size === 1 ? [...selectedVenues][0] : undefined;
  const { streamUrl, pollUrl } = useMemo(() => {
    const encodedMint = encodeURIComponent(mint);
    const qs = singleVenue ? `?venue=${encodeURIComponent(singleVenue)}` : "";
    return {
      streamUrl: `/api/v1/tokens/${encodedMint}/orderbook/stream${qs}`,
      pollUrl: `/api/v1/tokens/${encodedMint}/orderbook${qs}`,
    };
  }, [mint, singleVenue]);

  const skipNetwork = initialData !== null && selectedVenues.size === 0;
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

  const clientFilter = selectedVenues.size > 1 ? selectedVenues : new Set<BookVenueId>();
  const rawAsks = filterBookSide(data?.asks ?? [], clientFilter, VISIBLE_LEVELS);
  const asks = [...rawAsks].reverse();
  const bids = filterBookSide(data?.bids ?? [], clientFilter, VISIBLE_LEVELS);
  const maxAsk = asks.reduce((acc, lvl) => Math.max(lvl.total, acc), 0);
  const maxBid = bids.reduce((acc, lvl) => Math.max(lvl.total, acc), 0);
  const maxTotal = Math.max(maxAsk, maxBid, 1);
  const hasLevels = asks.length > 0 || bids.length > 0;
  const showVenueBar = l2Capable || data?.mode === "l2" || selectedVenues.size > 0;
  const showVenueTag = singleVenue === undefined && data?.mode === "l2";
  const bidPct = bidImbalancePct(bids, rawAsks);
  const health = summarizeVenueHealth(data?.venueStats);
  const healthySet = new Set(
    (data?.venueStats ?? []).filter((s) => s.healthy && !s.stale).map((s) => s.venue),
  );
  const arbBps = data?.arbEdgeBps ?? null;

  const toggleVenue = (id: BookVenueId) => {
    setSelectedVenues((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <aside className={styles["obPane"]} aria-label={`${symbol} live orderbook`}>
      {showVenueBar ? (
        <OrderbookVenueBar
          selectedVenues={selectedVenues}
          healthySet={healthySet}
          onResetAll={() => setSelectedVenues(new Set())}
          onToggleVenue={toggleVenue}
          classes={{
            bar: styles["obVenueBar"],
            btn: styles["obVenueBtn"],
            btnOn: styles["obVenueBtnOn"],
            dot: styles["obVenueDot"],
          }}
        />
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
                key={`a-${lvl.venue ?? "x"}-${lvl.price}-${lvl.total}`}
                level={lvl}
                maxTotal={maxTotal}
                side="ask"
                flash={diff.rowFlash.get(rowKey("ask", lvl.price))}
                showVenueTag={showVenueTag}
                onPick={onPickLevel ? () => onPickLevel("buy", lvl.price, lvl.size) : undefined}
              />
            ))}
          </ul>

          <div className={styles["obSpread"]}>
            <span className={styles["obMid"]} data-tick={diff.midTick ?? undefined}>
              {data?.midPrice != null ? formatBookPriceBare(data.midPrice) : "—"}
            </span>
            <span className={styles["obSpreadMeta"]}>
              <span className={cx(styles["obSpreadBps"], data?.crossed && styles["obCrossed"])}>
                {formatBookSpreadSummary(
                  rawAsks[0],
                  bids[0],
                  data?.spreadBps ?? null,
                  data?.crossed,
                )}
              </span>
              {arbBps !== null && arbBps > 0 ? (
                <span className={styles["obArbPill"]}>Arb +{arbBps.toFixed(1)} bps</span>
              ) : null}
            </span>
          </div>

          <ul className={cx(styles["obList"], styles["obBids"])} aria-label="Bids">
            {bids.map((lvl) => (
              <LevelRow
                key={`b-${lvl.venue ?? "x"}-${lvl.price}-${lvl.total}`}
                level={lvl}
                maxTotal={maxTotal}
                side="bid"
                flash={diff.rowFlash.get(rowKey("bid", lvl.price))}
                showVenueTag={showVenueTag}
                onPick={onPickLevel ? () => onPickLevel("sell", lvl.price, lvl.size) : undefined}
              />
            ))}
          </ul>

          {bidPct !== null ? (
            <OrderbookImbalanceBar
              bidPct={bidPct}
              classes={{
                wrap: styles["obImbalance"],
                bidText: styles["obBid"],
                askText: styles["obAsk"],
                svg: styles["obImbSvg"],
                bidFill: styles["obImbBid"],
                askFill: styles["obImbAsk"],
              }}
            />
          ) : null}
        </>
      )}

      {data !== null ? (
        <div className={styles["obFoot"]}>
          {live ? <span className={styles["obLiveDot"]} aria-hidden="true" /> : null}
          <span>{formatBookVenueLabel(data.mode, data.venue)}</span>
          {health !== null ? (
            <span className={styles["obHealth"]}>
              {health.liveCount}/{health.totalCount} live
              {health.medianMs !== null ? ` · ${health.medianMs}ms` : ""}
            </span>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
