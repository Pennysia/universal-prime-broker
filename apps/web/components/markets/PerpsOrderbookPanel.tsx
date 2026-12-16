"use client";

import { useMemo, useState } from "react";
import {
  type RowFlashToken,
  rowKey,
  useOrderbookStream,
} from "../../lib/market/useOrderbookStream";
import { cx } from "../../lib/ui/cx";
import { Badge } from "../ui/Badge";
import styles from "./Markets.module.css";
import { formatBookPrice, formatBookSize, formatSpreadBps, venueLabel } from "./markets-model";
import type { L2PerpsVenueId, PerpsBookLevel, PerpsOrderbookResponse } from "./types";

type BookVenueFilter = "all" | L2PerpsVenueId;

const MAX_ROWS = 8;
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

function depthWidth(total: number, maxTotal: number): number {
  if (maxTotal <= 0 || !Number.isFinite(total)) return 0;
  return Math.max(2, Math.min(100, Math.round((total / maxTotal) * 100)));
}

function formatVenuesLabel(book: PerpsOrderbookResponse): string {
  if (book.venues && book.venues.length > 0) {
    return `${book.venues.map((v) => venueLabel(v)).join(" + ")} L2`;
  }
  return book.venue ? `${book.venue} L2` : "L2 Orderbook";
}

function BookRows({
  rows,
  maxTotal,
  side,
  rowFlash,
}: {
  readonly rows: readonly PerpsBookLevel[];
  readonly maxTotal: number;
  readonly side: "ask" | "bid";
  readonly rowFlash: ReadonlyMap<string, RowFlashToken>;
}) {
  return (
    <div className={styles["obRows"]}>
      {rows.map((level) => {
        const pct = depthWidth(level.total, maxTotal);
        const flash = rowFlash.get(rowKey(side, level.price));
        return (
          <div
            key={`${side}-${level.price}`}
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

/** Toggleable, visibility-aware live SSE L2 orderbook for the selected perps market. */
export function PerpsOrderbookPanel({
  symbol,
  initialBook,
  defaultOpen = true,
  fetchFn = defaultFetch,
}: PerpsOrderbookPanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [venueFilter, setVenueFilter] = useState<BookVenueFilter>("all");

  const { streamUrl, pollUrl } = useMemo(() => {
    const clean = symbol.trim();
    if (clean === "") return { streamUrl: null, pollUrl: null };
    const params = new URLSearchParams({ symbol: clean });
    if (venueFilter !== "all") params.set("venue", venueFilter);
    const qs = params.toString();
    return {
      streamUrl: `/api/v1/perps/book/stream?${qs}`,
      pollUrl: `/api/v1/perps/book?${qs}`,
    };
  }, [symbol, venueFilter]);

  const skipNetwork =
    initialBook !== undefined && venueFilter === "all" && initialBook?.symbol === symbol;

  const {
    data: book,
    loading,
    diff,
    refresh,
  } = useOrderbookStream<PerpsOrderbookResponse>({
    streamUrl,
    pollUrl,
    open,
    initialData: initialBook ?? null,
    skipNetwork,
    fetchFn,
  });

  const asks = (book?.asks ?? []).slice(0, MAX_ROWS).reverse();
  const bids = (book?.bids ?? []).slice(0, MAX_ROWS);
  const maxAsk = asks.reduce((m, row) => Math.max(m, row.total), 0);
  const maxBid = bids.reduce((m, row) => Math.max(m, row.total), 0);
  const hasLevels = asks.length > 0 || bids.length > 0;

  return (
    <section className={styles["obCard"]} aria-label={`${symbol} consolidated L2 orderbook`}>
      <div className={styles["obHead"]}>
        <div className={styles["obTitleGroup"]}>
          <h2 className={styles["obTitle"]}>{symbol}-PERP Orderbook</h2>
          {book !== null && hasLevels ? (
            <Badge tone="neutral">{formatVenuesLabel(book)}</Badge>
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
          <fieldset className={styles["obVenueBar"]} aria-label="Orderbook venue">
            {(
              [
                ["all", "All"],
                ["pacifica", "Pacifica"],
                ["phoenix", "Phoenix"],
                ["bulk", "Bulk"],
                ["hyperliquid", "Hyperliquid"],
                ["aster", "Aster"],
                ["backpack", "Backpack"],
              ] as const
            ).map(([key, label]) => (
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
              <BookRows rows={asks} maxTotal={maxAsk} side="ask" rowFlash={diff.rowFlash} />
              <div className={styles["obMid"]}>
                <span className={styles["obMidPrice"]} data-tick={diff.midTick ?? undefined}>
                  Mid {formatBookPrice(book?.midPrice ?? null)}
                </span>
                <span className={styles["muted"]}>
                  Spread {formatSpreadBps(book?.spreadBps ?? null)}
                </span>
              </div>
              <BookRows rows={bids} maxTotal={maxBid} side="bid" rowFlash={diff.rowFlash} />
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
