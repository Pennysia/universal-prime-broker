"use client";

/**
 * Shared orderbook UI controls for both `TokenOrderbook` and `PerpsOrderbookPanel`:
 * - Multi-select venue toggle bar across all 9 L2 venues with live health dots
 * - Pure SVG Bid/Ask depth imbalance ratio bar (zero inline styles)
 */
import { useMemo, useState } from "react";
import { cx } from "../../../lib/ui/cx";
import { PERPS_LOGO_FILE } from "../../ui/ProviderLogo";
import { findArbOpportunity } from "./arb-ticket-math";
import { CrossVenueArbModal } from "./CrossVenueArbModal";
import {
  ALL_L2_BOOK_VENUES,
  type BookVenueId,
  SOLANA_L2_BOOK_VENUES,
  VENUE_NAME_MAP,
} from "./orderbook-view";
import type { OrderbookLevel } from "./types";

export interface OrderbookVenueBarProps {
  readonly selectedVenues: ReadonlySet<BookVenueId>;
  readonly healthySet: ReadonlySet<string>;
  readonly availableVenues?: readonly string[] | undefined;
  readonly onResetAll: () => void;
  readonly onToggleVenue: (venue: BookVenueId) => void;
  readonly classes: {
    readonly bar: string | undefined;
    readonly btn: string | undefined;
    readonly btnOn: string | undefined;
    readonly dot: string | undefined;
  };
}

export function OrderbookVenueBar({
  selectedVenues,
  healthySet,
  availableVenues,
  onResetAll,
  onToggleVenue,
  classes,
}: OrderbookVenueBarProps) {
  const extraSet = new Set<string>([...(availableVenues ?? []), ...selectedVenues]);
  const solanaIds = new Set<string>(SOLANA_L2_BOOK_VENUES.map(([id]) => id));
  const venueList = ALL_L2_BOOK_VENUES.filter(([id]) => solanaIds.has(id) || extraSet.has(id));
  return (
    <fieldset className={classes.bar} aria-label="Orderbook venue">
      <button
        type="button"
        className={cx(classes.btn, selectedVenues.size === 0 && classes.btnOn)}
        aria-pressed={selectedVenues.size === 0}
        onClick={onResetAll}
      >
        All
      </button>
      {venueList.map(([id, label]) => {
        const active = selectedVenues.has(id);
        return (
          <button
            key={id}
            type="button"
            className={cx(classes.btn, active && classes.btnOn)}
            aria-pressed={active}
            onClick={() => onToggleVenue(id)}
          >
            {healthySet.has(id) ? <span className={classes.dot} aria-hidden="true" /> : null}
            {label}
          </button>
        );
      })}
    </fieldset>
  );
}

export interface OrderbookImbalanceBarProps {
  readonly bidPct: number;
  readonly classes: {
    readonly wrap: string | undefined;
    readonly bidText: string | undefined;
    readonly askText: string | undefined;
    readonly svg: string | undefined;
    readonly bidFill: string | undefined;
    readonly askFill: string | undefined;
  };
}

export function OrderbookImbalanceBar({ bidPct, classes }: OrderbookImbalanceBarProps) {
  return (
    <div className={classes.wrap} title={`Orderbook imbalance ${bidPct}% bids`}>
      <span className={classes.bidText}>{bidPct}%</span>
      <svg
        className={classes.svg}
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Orderbook imbalance ${bidPct}% bids`}
      >
        <title>{`Orderbook imbalance ${bidPct}% bids`}</title>
        <rect x={0} y={0} width={bidPct} height={6} rx={2} className={classes.bidFill} />
        <rect x={bidPct} y={0} width={100 - bidPct} height={6} rx={2} className={classes.askFill} />
      </svg>
      <span className={classes.askText}>{100 - bidPct}%</span>
    </div>
  );
}

/** Compact 14px self-hosted brand logo for a consolidated L2 orderbook level. */
export function OrderbookVenueLogo({
  venue,
  className,
}: {
  readonly venue: string | undefined;
  readonly className: string | undefined;
}) {
  if (!venue) return null;
  const file = PERPS_LOGO_FILE[venue];
  if (!file) return null;
  const label = VENUE_NAME_MAP[venue] ?? venue;
  return (
    // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
    <img
      src={`/brand/sources/${file}.png`}
      alt={label}
      title={label}
      width={14}
      height={14}
      loading="lazy"
      decoding="async"
      className={className}
    />
  );
}

/** Interactive `Arb +X.X bps` trigger button + Cross-Venue Basis / Arb Ticket dialog. */
export function OrderbookArbTrigger({
  symbol,
  arbBps,
  asks,
  bids,
  className,
}: {
  readonly symbol: string;
  readonly arbBps: number | null;
  readonly asks: readonly OrderbookLevel[];
  readonly bids: readonly OrderbookLevel[];
  readonly className: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const opp = useMemo(
    () => (arbBps !== null && arbBps > 0 ? findArbOpportunity(asks, bids) : null),
    [arbBps, asks, bids],
  );
  if (arbBps === null || arbBps <= 0) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        title="Open Cross-Venue Basis / Arb Ticket"
        onClick={() => setOpen(true)}
      >
        Arb +{arbBps.toFixed(1)} bps ↗
      </button>
      {open && opp?.headline != null ? (
        <CrossVenueArbModal
          symbol={symbol}
          pair={opp.headline}
          executableFallback={opp.executablePair}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
