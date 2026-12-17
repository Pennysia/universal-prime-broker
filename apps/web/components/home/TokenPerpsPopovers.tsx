"use client";

import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import {
  type FundingAggregationMethod,
  formatFundingApr,
  formatFundingHourlyPct,
} from "../../lib/perps/token-perps";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { formatLeverage } from "../token/provider-groups";
import { PerpsVenueLogo } from "../ui/ProviderLogo";
import styles from "./CellHoverPopover.module.css";

const METHOD_LABEL: Readonly<Record<FundingAggregationMethod, string>> = {
  "oi-weighted": "OI-weighted average",
  "venue-average": "Equal-weight average",
  "single-venue": "Single live venue",
};

function fundingToneClass(bps: number | null): string | undefined {
  if (bps === null || !Number.isFinite(bps) || Math.abs(bps) < 0.005) return undefined;
  return bps > 0 ? styles["pos"] : styles["neg"];
}

/** Open Interest column hover breakdown: total OI, max leverage, and per-venue OI shares. */
export function OpenInterestPopover({ token }: { readonly token: EnrichedToken }) {
  const perps = token.perps ?? null;
  const tradeHref = token.verified === false ? tokenPath(token.mint) : tokenPath(token.symbol);

  if (perps === null) {
    return (
      <>
        <div className={styles["head"]}>
          <span className={styles["title"]}>Open Interest</span>
          <span className={styles["headline"]}>—</span>
        </div>
        <p className={styles["desc"]}>
          No active perpetual futures market for {token.symbol} across integrated Solana &amp;
          cross-venue perp providers.
        </p>
        <div className={styles["foot"]}>
          <span>Spot only</span>
          <span>Live perp feed</span>
        </div>
      </>
    );
  }

  const totalOi = perps.totalOpenInterestUsd;
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>{perps.perpSymbol}-PERP Open Interest</span>
        <span className={styles["headline"]}>{formatCompact(totalOi)}</span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Active perp venues</span>
          <span className={styles["statVal"]}>{perps.venues.length}</span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Max leverage</span>
          <span className={styles["statVal"]}>Up to {formatLeverage(perps.maxLeverage)}x</span>
        </div>
      </div>
      <div className={styles["rows"]}>
        {perps.venues.map((v) => {
          const share =
            totalOi !== null && totalOi > 0 && v.openInterestUsd !== null
              ? `${((v.openInterestUsd / totalOi) * 100).toFixed(0)}%`
              : null;
          return (
            <div key={v.venue} className={styles["venueRow"]}>
              <span className={styles["venueId"]}>
                <PerpsVenueLogo venue={v.venue} label={v.venueName} size={20} />
                <span className={styles["venueName"]}>{v.venueName}</span>
                <span className={styles["venueLev"]}>{formatLeverage(v.maxLeverage)}x</span>
              </span>
              <span className={styles["venueRight"]}>
                <span className={styles["statVal"]}>{formatCompact(v.openInterestUsd)}</span>
                {share !== null ? <span className={styles["venueSub"]}>{share}</span> : null}
              </span>
            </div>
          );
        })}
      </div>
      <div className={styles["actions"]}>
        <Link
          href={tradeHref}
          className={cx(styles["actionBtn"], styles["primaryAction"])}
          prefetch={false}
        >
          Trade perps →
        </Link>
        <Link href="/perps" className={styles["actionBtn"]} prefetch={false}>
          All perp markets
        </Link>
      </div>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>Live perp venues ({perps.venues.length})</span>
      </div>
    </>
  );
}

/** Funding Rate column hover breakdown: OI-weighted headline rate + per-venue 1h & APR rates. */
export function FundingPopover({ token }: { readonly token: EnrichedToken }) {
  const perps = token.perps ?? null;
  const tradeHref = token.verified === false ? tokenPath(token.mint) : tokenPath(token.symbol);

  if (perps === null) {
    return (
      <>
        <div className={styles["head"]}>
          <span className={styles["title"]}>Funding Rate (1h)</span>
          <span className={styles["headline"]}>—</span>
        </div>
        <p className={styles["desc"]}>
          No perpetual funding rate available for {token.symbol}. Spot swaps do not incur funding.
        </p>
        <div className={styles["foot"]}>
          <span>Spot only</span>
          <span>Live perp feed</span>
        </div>
      </>
    );
  }

  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>{perps.perpSymbol}-PERP Funding (1h)</span>
        <span className={cx(styles["headline"], fundingToneClass(perps.fundingRateHourlyBps))}>
          {formatFundingHourlyPct(perps.fundingRateHourlyBps)}
        </span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Annualized</span>
          <span className={cx(styles["statVal"], fundingToneClass(perps.fundingRateHourlyBps))}>
            {formatFundingApr(perps.fundingRateHourlyBps)}
          </span>
        </div>
        {perps.fundingMethod !== null ? (
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Headline basis</span>
            <span className={styles["statVal"]}>{METHOD_LABEL[perps.fundingMethod]}</span>
          </div>
        ) : null}
      </div>
      <div className={styles["rows"]}>
        {perps.venues.map((v) => (
          <div key={v.venue} className={styles["venueRow"]}>
            <span className={styles["venueId"]}>
              <PerpsVenueLogo venue={v.venue} label={v.venueName} size={20} />
              <span className={styles["venueName"]}>{v.venueName}</span>
              {v.isBorrowFee ? <span className={styles["venueLev"]}>Borrow</span> : null}
            </span>
            <span className={styles["venueRight"]}>
              <span
                className={cx(
                  styles["statVal"],
                  v.isBorrowFee ? undefined : fundingToneClass(v.fundingRateHourlyBps),
                )}
              >
                {formatFundingHourlyPct(v.fundingRateHourlyBps)}
              </span>
              <span className={styles["venueSub"]}>
                {v.isBorrowFee
                  ? `${formatFundingApr(v.fundingRateHourlyBps)} borrow`
                  : formatFundingApr(v.fundingRateHourlyBps)}
              </span>
            </span>
          </div>
        ))}
      </div>
      <p className={styles["desc"]}>
        Positive 2-sided funding means longs pay shorts; negative means shorts pay longs.
        {perps.venues.some((v) => v.isBorrowFee)
          ? " Pool borrow fees (e.g. Jupiter Perps) apply to both sides and are excluded from the 2-sided headline rate."
          : " Rates vary by venue."}
      </p>
      <div className={styles["actions"]}>
        <Link
          href={tradeHref}
          className={cx(styles["actionBtn"], styles["primaryAction"])}
          prefetch={false}
        >
          Trade perps →
        </Link>
        <Link href="/perps" className={styles["actionBtn"]} prefetch={false}>
          Compare venues
        </Link>
      </div>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>Live perp venues ({perps.venues.length})</span>
      </div>
    </>
  );
}
