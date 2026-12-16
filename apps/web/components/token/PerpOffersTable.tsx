"use client";

import { cx } from "../../lib/ui/cx";
import {
  formatDecimalUsd,
  formatLeverage,
  type PerpsMarketItem,
  type PerpsPreviewItem,
  type PerpsVenueId,
  venueDisplayName,
} from "./provider-groups";
import styles from "./TokenOffersPanel.module.css";

export interface PerpOffersTableProps {
  readonly embedded?: boolean;
  readonly symbol: string;
  readonly previews: readonly PerpsPreviewItem[];
  readonly refusals?: readonly { readonly venue: PerpsVenueId; readonly reason: string }[];
  readonly markets?: readonly PerpsMarketItem[];
  readonly loading: boolean;
  readonly live?: boolean;
  readonly error: string | null;
  readonly selectedVenue: PerpsVenueId | null;
  readonly onSelectVenue?: ((venue: PerpsVenueId) => void) | undefined;
  readonly onRefresh?: (() => void) | undefined;
}

function formatHourlyBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return "—";
  const sign = bps > 0 ? "+" : "";
  return `${sign}${bps.toFixed(2)} bps/hr`;
}

/** Ranked multi-venue perpetual offers card (`Available perp offers (N)`). */
export function PerpOffersTable({
  embedded = false,
  symbol,
  previews,
  refusals = [],
  markets = [],
  loading,
  live = false,
  error,
  selectedVenue,
  onSelectVenue,
  onRefresh,
}: PerpOffersTableProps) {
  const maxByVenue = new Map<PerpsVenueId, number>();
  for (const m of markets) maxByVenue.set(m.venue, m.maxLeverage);
  return (
    <section
      className={embedded ? styles["embedded"] : styles["card"]}
      aria-label={`Available perp offers for ${symbol}`}
    >
      <div className={styles["header"]}>
        {embedded ? (
          <span className={styles["metaLine"]}>
            {previews.length > 0
              ? `${previews.length} ${previews.length === 1 ? "perp venue" : "perp venues"} · live comparison`
              : "Perp venue comparison"}
          </span>
        ) : (
          <h2 className={styles["title"]}>Available perp offers ({previews.length})</h2>
        )}
        <div className={styles["refreshRow"]}>
          <span className={styles["liveStatus"]}>
            {live ? <span className={styles["liveDot"]} aria-hidden="true" /> : null}
            {loading ? "Quoting venues…" : live ? "Live streaming" : "Live venue comparison"}
          </span>
          {onRefresh ? (
            <button
              type="button"
              className={styles["refreshBtn"]}
              disabled={loading}
              onClick={onRefresh}
            >
              Refresh
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className={styles["error"]} role="alert">
          {error}
        </p>
      ) : previews.length === 0 ? (
        <p className={styles["empty"]}>
          {loading
            ? "Comparing Pacifica, Bulk, GMTrade, Jupiter Perps, and omnichain venues…"
            : "Enter a USDC margin amount in the trade box to compare live perp venues."}
        </p>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Venue</th>
                <th scope="col" className={styles["end"]}>
                  Entry price
                </th>
                <th scope="col" className={styles["end"]}>
                  Est. fee
                </th>
                <th scope="col" className={styles["end"]}>
                  Funding / hr
                </th>
                <th scope="col" className={styles["end"]}>
                  Est. liq.
                </th>
                <th scope="col" className={styles["end"]}>
                  Edge
                </th>
              </tr>
            </thead>
            <tbody>
              {previews.map((item, idx) => {
                const selected =
                  selectedVenue === item.venue || (selectedVenue == null && idx === 0);
                return (
                  <tr
                    key={item.venue}
                    className={cx(styles["row"], selected && styles["rowSelected"])}
                    onClick={() => onSelectVenue?.(item.venue)}
                  >
                    <td className={styles["rank"]}>{idx + 1}</td>
                    <td>
                      <span className={styles["providerCell"]}>
                        <span className={styles["providerName"]}>
                          {venueDisplayName(item.venue)}
                        </span>
                        {maxByVenue.has(item.venue) ? (
                          <span className={styles["routeTag"]}>
                            max {formatLeverage(maxByVenue.get(item.venue) ?? item.leverage)}x
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td className={styles["end"]}>{formatDecimalUsd(item.entryPriceUsd)}</td>
                    <td className={styles["end"]}>{formatDecimalUsd(item.estimatedFeeUsd)}</td>
                    <td className={styles["end"]}>{formatHourlyBps(item.fundingHourlyBps)}</td>
                    <td className={styles["end"]}>
                      {formatDecimalUsd(item.estLiquidationPriceUsd)}
                    </td>
                    <td className={styles["end"]}>
                      {idx === 0 ? (
                        <span className={styles["bestPill"]}>
                          {item.savingsBpsVsNext != null && item.savingsBpsVsNext > 0
                            ? `Best · saves ${item.savingsBpsVsNext.toFixed(1)} bps`
                            : "Best"}
                        </span>
                      ) : (
                        <span className={styles["gapText"]}>
                          {item.allInCostBps.toFixed(1)} bps
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {refusals.length > 0 ? (
        <div className={styles["footNote"]}>
          {refusals.map((r) => (
            <span key={r.venue} className={styles["routeTag"]}>
              {venueDisplayName(r.venue)}: {r.reason}
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}
