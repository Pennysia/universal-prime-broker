"use client";

/**
 * Shared orderbook UI controls for both `TokenOrderbook` and `PerpsOrderbookPanel`:
 * - Multi-select venue toggle bar across all 9 L2 venues with live health dots
 * - Pure SVG Bid/Ask depth imbalance ratio bar (zero inline styles)
 */
import { cx } from "../../../lib/ui/cx";
import { PERPS_LOGO_FILE } from "../../ui/ProviderLogo";
import { ALL_L2_BOOK_VENUES, type BookVenueId, VENUE_NAME_MAP } from "./orderbook-view";

export interface OrderbookVenueBarProps {
  readonly selectedVenues: ReadonlySet<BookVenueId>;
  readonly healthySet: ReadonlySet<string>;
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
  onResetAll,
  onToggleVenue,
  classes,
}: OrderbookVenueBarProps) {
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
      {ALL_L2_BOOK_VENUES.map(([id, label]) => {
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
