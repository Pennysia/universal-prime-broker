"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import { PerpsVenueLogo } from "../ui/ProviderLogo";
import {
  canExecutePerpsAction,
  formatDecimalUsd,
  formatLeverage,
  type PerpsMarketItem,
  type PerpsVenueId,
  venueDisplayName,
} from "./provider-groups";
import styles from "./TokenPerpsPanel.module.css";

export interface TokenPerpsPanelProps {
  readonly symbol: string;
  readonly markets: readonly PerpsMarketItem[];
  readonly onTradeVenue?: ((venue: PerpsVenueId, maxLeverage: number) => void) | undefined;
}

function parseUsdDigits(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d{1,15}(?:\.\d{1,6})?$/.test(trimmed)) return null;
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  let whole = 0;
  for (let i = 0; i < wholePart.length; i += 1) whole = whole * 10 + (wholePart.charCodeAt(i) - 48);
  let frac = 0;
  for (let i = 0; i < fracPart.length; i += 1) frac = frac * 10 + (fracPart.charCodeAt(i) - 48);
  const value = whole + (fracPart.length === 0 ? 0 : frac / 10 ** fracPart.length);
  return value > 0 ? value : null;
}

function formatCompactUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "—";
  if (amount >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(1)}K`;
  return `$${amount.toFixed(0)}`;
}

function formatFunding(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return "—";
  const sign = bps > 0 ? "+" : "";
  return `${sign}${bps.toFixed(3)} bps/hr`;
}

function formatApr(bps: number | null): string | null {
  if (bps === null || !Number.isFinite(bps)) return null;
  const apr = (bps / 100) * 24 * 365;
  const sign = apr > 0 ? "+" : "";
  return `${sign}${apr.toFixed(1)}% APR`;
}

function formatFee(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return "—";
  return `${bps.toFixed(1)} bps`;
}

/**
 * Cross-venue perpetual markets summary and venue comparison table rendered ONLY
 * on perp-enabled tokens (never mounted when a token has no active perp markets).
 */
export function TokenPerpsPanel({ symbol, markets, onTradeVenue }: TokenPerpsPanelProps) {
  if (markets.length === 0) return null;

  const sorted = [...markets].sort((a, b) => {
    const execDiff =
      (canExecutePerpsAction(b.venue, "open") ? 1 : 0) -
      (canExecutePerpsAction(a.venue, "open") ? 1 : 0);
    if (execDiff !== 0) return execDiff;
    const oiA = parseUsdDigits(a.openInterestUsd) ?? 0;
    const oiB = parseUsdDigits(b.openInterestUsd) ?? 0;
    if (oiB !== oiA) return oiB - oiA;
    return b.maxLeverage - a.maxLeverage;
  });

  const execCount = sorted.filter((m) => canExecutePerpsAction(m.venue, "open")).length;
  const maxLev = sorted.reduce((acc, m) => Math.max(acc, m.maxLeverage), 1);
  const fundings = sorted
    .map((m) => m.fundingRateHourlyBps)
    .filter((f): f is number => f !== null && Number.isFinite(f));
  const minFunding = fundings.length > 0 ? Math.min(...fundings) : null;
  const maxFunding = fundings.length > 0 ? Math.max(...fundings) : null;
  const oiValues = sorted
    .map((m) => parseUsdDigits(m.openInterestUsd))
    .filter((n): n is number => n !== null);
  const totalOi = oiValues.length > 0 ? oiValues.reduce((sum, n) => sum + n, 0) : null;

  return (
    <section className={styles["panel"]} aria-label={`${symbol} perpetual markets`}>
      <div className={styles["statsGrid"]}>
        <div className={styles["statCard"]}>
          <span className={styles["statLabel"]}>Perp Venues</span>
          <span className={styles["statValue"]}>{sorted.length} live</span>
          <span className={styles["statMeta"]}>
            {execCount} executable · {sorted.length - execCount} quote/L2
          </span>
        </div>
        <div className={styles["statCard"]}>
          <span className={styles["statLabel"]}>Max Leverage</span>
          <span className={styles["statValue"]}>Up to {formatLeverage(maxLev)}x</span>
          <span className={styles["statMeta"]}>Cross-venue ceiling</span>
        </div>
        <div className={styles["statCard"]}>
          <span className={styles["statLabel"]}>1h Funding Range</span>
          <span className={styles["statValue"]}>
            {minFunding !== null && maxFunding !== null
              ? minFunding === maxFunding
                ? formatFunding(minFunding)
                : `${minFunding.toFixed(2)} to ${maxFunding.toFixed(2)} bps`
              : "—"}
          </span>
          <span className={styles["statMeta"]}>
            {minFunding !== null ? (formatApr(minFunding) ?? "Hourly rate") : "Not reported"}
          </span>
        </div>
        <div className={styles["statCard"]}>
          <span className={styles["statLabel"]}>Combined Open Interest</span>
          <span className={styles["statValue"]}>
            {totalOi !== null ? formatCompactUsd(totalOi) : "—"}
          </span>
          <span className={styles["statMeta"]}>
            {oiValues.length > 0
              ? `Across ${oiValues.length} reporting ${oiValues.length === 1 ? "venue" : "venues"}`
              : "Not reported"}
          </span>
        </div>
      </div>

      <div className={styles["tableWrap"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Venue</th>
              <th scope="col" className={styles["end"]}>
                Mark
              </th>
              <th scope="col" className={styles["end"]}>
                Index
              </th>
              <th scope="col" className={styles["end"]}>
                1h Funding
              </th>
              <th scope="col" className={styles["end"]}>
                Open Interest
              </th>
              <th scope="col" className={styles["end"]}>
                Max Lev.
              </th>
              <th scope="col" className={styles["end"]}>
                Taker Fee
              </th>
              <th scope="col" className={styles["end"]}>
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((market) => {
              const executable = canExecutePerpsAction(market.venue, "open");
              const oiNum = parseUsdDigits(market.openInterestUsd);
              const fundClass =
                market.fundingRateHourlyBps === null
                  ? styles["muted"]
                  : market.fundingRateHourlyBps > 0
                    ? styles["pos"]
                    : market.fundingRateHourlyBps < 0
                      ? styles["neg"]
                      : undefined;
              return (
                <tr key={market.venue}>
                  <td>
                    <span className={styles["venueCell"]}>
                      <PerpsVenueLogo
                        venue={market.venue}
                        label={venueDisplayName(market.venue)}
                        size={20}
                      />
                      <span className={styles["venueName"]}>{venueDisplayName(market.venue)}</span>
                      <span className={executable ? styles["badgeLive"] : styles["badgeQuote"]}>
                        {executable ? "Live" : "Quote/L2"}
                      </span>
                    </span>
                  </td>
                  <td className={styles["end"]}>{formatDecimalUsd(market.markPriceUsd)}</td>
                  <td className={cx(styles["end"], styles["muted"])}>
                    {formatDecimalUsd(market.indexPriceUsd)}
                  </td>
                  <td className={cx(styles["end"], fundClass)}>
                    {formatFunding(market.fundingRateHourlyBps)}
                  </td>
                  <td className={styles["end"]}>
                    {oiNum !== null ? formatCompactUsd(oiNum) : "—"}
                  </td>
                  <td className={styles["end"]}>{formatLeverage(market.maxLeverage)}x</td>
                  <td className={cx(styles["end"], styles["muted"])}>
                    {formatFee(market.takerFeeBps)}
                  </td>
                  <td className={styles["end"]}>
                    {executable && onTradeVenue !== undefined ? (
                      <button
                        type="button"
                        className={styles["tradeBtn"]}
                        onClick={() => onTradeVenue(market.venue, market.maxLeverage)}
                      >
                        Trade
                      </button>
                    ) : (
                      <Link href="/perps" className={styles["compareLink"]}>
                        Analytics ↗
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
