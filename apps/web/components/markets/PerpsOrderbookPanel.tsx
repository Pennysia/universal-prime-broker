"use client";

import { useMemo, useState } from "react";
import {
  type RowFlashToken,
  rowKey,
  useOrderbookStream,
} from "../../lib/market/useOrderbookStream";
import { cx } from "../../lib/ui/cx";
import { OrderbookImbalanceBar, OrderbookVenueBar } from "../token/depth/OrderbookChrome";
import {
  type BookVenueId,
  bidImbalancePct,
  filterBookSide,
  formatCrossedOrSpreadBps,
  summarizeVenueHealth,
  VENUE_NAME_MAP,
  VENUE_SHORT_MAP,
} from "../token/depth/orderbook-view";
import { Badge } from "../ui/Badge";
import styles from "./Markets.module.css";
import { formatBookPrice, formatBookSize, venueLabel } from "./markets-model";
import type { PerpsBookLevel, PerpsOrderbookResponse } from "./types";

const MAX_ROWS = 8;
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

function depthWidth(total: number, maxTotal: number): number {
  if (maxTotal <= 0 || !Number.isFinite(total)) return 0;
  return Math.max(2, Math.min(100, Math.round((total / maxTotal) * 100)));
}

function formatVenuesLabel(book: PerpsOrderbookResponse): string {
  if (book.venues && book.venues.length > 0) {
    const names = book.venues.map((v) => venueLabel(v));
    return names.length > 4
      ? `${names.slice(0, 4).join(" + ")} +${names.length - 4} L2`
      : `${names.join(" + ")} L2`;
  }
  return book.venue ? `${book.venue} L2` : "L2 Orderbook";
}

function BookRows({
  rows,
  maxTotal,
  side,
  rowFlash,
  showVenueTag,
}: {
  readonly rows: readonly PerpsBookLevel[];
  readonly maxTotal: number;
  readonly side: "ask" | "bid";
  readonly rowFlash: ReadonlyMap<string, RowFlashToken>;
  readonly showVenueTag: boolean;
}) {
  return (
    <div className={styles["obRows"]}>
      {rows.map((level) => {
        const pct = depthWidth(level.total, maxTotal);
        const flash = rowFlash.get(rowKey(side, level.price));
        const vShort =
          showVenueTag && level.venue ? (VENUE_SHORT_MAP[level.venue] ?? level.venue) : null;
        return (
          <div
            key={`${side}-${level.venue ?? "x"}-${level.price}-${level.total}`}
            className={styles["obRow"]}
            data-side={side}
            data-flash={flash}
          >
            <svg
              className={styles["obBarSvg"]}
              viewBox="0 0 100 10"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <rect
                x={100 - pct}
                y={0}
                width={pct}
                height={10}
                className={side === "ask" ? styles["obBarAsk"] : styles["obBarBid"]}
              />
            </svg>
            <span
              className={cx(
                styles["obPrice"],
                side === "ask" ? styles["negative"] : styles["positive"],
              )}
            >
              {formatBookPrice(level.price)}
              {vShort !== null ? (
                <span
                  className={styles["obVenueTag"]}
                  title={level.venue ? (VENUE_NAME_MAP[level.venue] ?? level.venue) : undefined}
                >
                  {vShort}
                </span>
              ) : null}
            </span>
            <span className={styles["obNum"]}>{formatBookSize(level.size)}</span>
            <span className={cx(styles["obNum"], styles["muted"])}>
              {formatBookSize(level.total)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export interface PerpsOrderbookPanelProps {
  readonly symbol: string;
  readonly initialBook?: PerpsOrderbookResponse | null | undefined;
  readonly defaultOpen?: boolean;
  readonly fetchFn?: typeof fetch;
}

/** Toggleable, visibility-aware live SSE L2 orderbook across all 9 venues for `/perps`. */
export function PerpsOrderbookPanel({
  symbol,
  initialBook,
  defaultOpen = true,
  fetchFn = defaultFetch,
}: PerpsOrderbookPanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [selectedVenues, setSelectedVenues] = useState<ReadonlySet<BookVenueId>>(() => new Set());
  const singleVenue = selectedVenues.size === 1 ? [...selectedVenues][0] : undefined;

  const { streamUrl, pollUrl } = useMemo(() => {
    const clean = symbol.trim();
    if (clean === "") return { streamUrl: null, pollUrl: null };
    const params = new URLSearchParams({ symbol: clean });
    if (singleVenue !== undefined) params.set("venue", singleVenue);
    const qs = params.toString();
    return {
      streamUrl: `/api/v1/perps/book/stream?${qs}`,
      pollUrl: `/api/v1/perps/book?${qs}`,
    };
  }, [symbol, singleVenue]);

  const skipNetwork =
    initialBook !== undefined && selectedVenues.size === 0 && initialBook?.symbol === symbol;

  const {
    data: book,
    loading,
    diff,
    refresh,
  } = useOrderbookStream<PerpsOrderbookResponse>({
    streamUrl,
    pollUrl,
    open,
    initialData: skipNetwork ? (initialBook ?? null) : null,
    skipNetwork,
    fetchFn,
  });

  const clientFilter = selectedVenues.size > 1 ? selectedVenues : new Set<BookVenueId>();
  const rawAsks = filterBookSide(book?.asks ?? [], clientFilter, MAX_ROWS) as PerpsBookLevel[];
  const asks = [...rawAsks].reverse();
  const bids = filterBookSide(book?.bids ?? [], clientFilter, MAX_ROWS) as PerpsBookLevel[];
  const maxAsk = asks.reduce((m, row) => Math.max(m, row.total), 0);
  const maxBid = bids.reduce((m, row) => Math.max(m, row.total), 0);
  const hasLevels = asks.length > 0 || bids.length > 0;
  const bidPct = bidImbalancePct(bids, rawAsks);
  const health = summarizeVenueHealth(book?.venueStats);
  const healthySet = new Set(
    (book?.venueStats ?? []).filter((s) => s.healthy && !s.stale).map((s) => s.venue),
  );
  const arbBps = book?.arbEdgeBps ?? null;

  const toggleVenue = (id: BookVenueId) => {
    setSelectedVenues((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section className={styles["obCard"]} aria-label={`${symbol} consolidated L2 orderbook`}>
      <div className={styles["obHead"]}>
        <div className={styles["obTitleGroup"]}>
          <h2 className={styles["obTitle"]}>{symbol}-PERP Orderbook</h2>
          {book !== null && hasLevels ? (
            <Badge tone="neutral">{formatVenuesLabel(book)}</Badge>
          ) : null}
          {health !== null ? (
            <Badge tone="neutral">
              {health.liveCount}/{health.totalCount} live
              {health.medianMs !== null ? ` · ${health.medianMs}ms` : ""}
            </Badge>
          ) : null}
        </div>
        <div className={styles["obActions"]}>
          {open ? (
            <button
              type="button"
              className={styles["symbolAction"]}
              disabled={loading}
              onClick={() => void refresh()}
            >
              {loading ? "…" : "Refresh"}
            </button>
          ) : null}
          <button
            type="button"
            className={styles["symbolAction"]}
            aria-expanded={open}
            onClick={() => setOpen((prev) => !prev)}
          >
            {open ? "Hide" : "Show"}
          </button>
        </div>
      </div>

      {open ? (
        <>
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

          {!hasLevels ? (
            <p className={styles["obEmpty"]}>
              {loading
                ? "Loading live L2 bids and asks…"
                : `No live L2 orderbook available for ${symbol} on this venue right now.`}
            </p>
          ) : (
            <div className={styles["obGrid"]}>
              <div className={styles["obColHead"]}>
                <span>Price</span>
                <span className={styles["obNum"]}>Size</span>
                <span className={styles["obNum"]}>Total</span>
              </div>
              <BookRows
                rows={asks}
                maxTotal={maxAsk}
                side="ask"
                rowFlash={diff.rowFlash}
                showVenueTag={singleVenue === undefined}
              />
              <div className={styles["obMid"]}>
                <span className={styles["obMidPrice"]} data-tick={diff.midTick ?? undefined}>
                  Mid {formatBookPrice(book?.midPrice ?? null)}
                </span>
                <span className={styles["obSpreadMeta"]}>
                  <span className={book?.crossed ? styles["positive"] : styles["muted"]}>
                    {book?.crossed
                      ? formatCrossedOrSpreadBps(book.spreadBps, true)
                      : `Spread ${formatCrossedOrSpreadBps(book?.spreadBps)}`}
                  </span>
                  {arbBps !== null && arbBps > 0 ? (
                    <Badge tone="positive">Arb +{arbBps.toFixed(1)} bps</Badge>
                  ) : null}
                </span>
              </div>
              <BookRows
                rows={bids}
                maxTotal={maxBid}
                side="bid"
                rowFlash={diff.rowFlash}
                showVenueTag={singleVenue === undefined}
              />
              {bidPct !== null ? (
                <OrderbookImbalanceBar
                  bidPct={bidPct}
                  classes={{
                    wrap: styles["obImbalance"],
                    bidText: styles["positive"],
                    askText: styles["negative"],
                    svg: styles["obImbSvg"],
                    bidFill: styles["obImbBid"],
                    askFill: styles["obImbAsk"],
                  }}
                />
              ) : null}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
