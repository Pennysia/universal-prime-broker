"use client";

import { BPS_ONE, floorDiv } from "@upb/core/bps";
import { DASH, groupThousands, MINUS } from "@upb/core/format";
import type { ProviderId } from "@upb/core/model/offer";
import type { FillRow, ReferenceMethod } from "@upb/core/model/report";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PROVIDER_PROFILES, providerProfile } from "../../lib/providers/catalog";
import { unpricedTitle } from "../../lib/report/reasons";
import { marketBeforeFill } from "../../lib/trade/receipt";
import { cx } from "../../lib/ui/cx";
import { depthTargetForFill, formatPoolSharePct, isOversizedPoolShare } from "../report/pool-share";
import { Badge } from "../ui/Badge";
import { Bps } from "../ui/Bps";
import { Card } from "../ui/Card";
import { Unknown } from "../ui/Unknown";
import styles from "./ExecutionScorecard.module.css";

export interface ScorecardDeliveryMetrics {
  readonly fillCount: number;
  readonly medianLandedVsQuotedBps: number | null;
  readonly beatQuoteRateBps: number | null;
  readonly beatQuoteRate: number | null;
}

export interface ScorecardDeliverySummary {
  readonly global: ScorecardDeliveryMetrics;
  readonly providers: Readonly<Record<string, ScorecardDeliveryMetrics>>;
  readonly sinceMs: number | null;
}

export interface ExecutionScorecardProps {
  readonly row: FillRow;
  readonly provider?: ProviderId | undefined;
  readonly initialDelivery?: ScorecardDeliverySummary | null | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}

/** Exact integer bps: floor((landed - quoted) * 10_000 / quoted); null when quote is absent/<=0. */
export function computeQuotedVsLandedBps(
  quotedRaw: bigint | null | undefined,
  landedRaw: bigint,
): bigint | null {
  if (quotedRaw == null || quotedRaw <= 0n || landedRaw < 0n) return null;
  return floorDiv((landedRaw - quotedRaw) * BPS_ONE, quotedRaw);
}

/** Formats an exact bigint signed bps delta for display (+3 bps, −2 bps, 0 bps, or —). */
export function formatQuotedVsLandedBps(bps: bigint | null): string {
  if (bps === null) return DASH;
  if (bps > 0n) return `+${groupThousands(bps.toString())} bps`;
  if (bps < 0n) return `${MINUS}${groupThousands((-bps).toString())} bps`;
  return "0 bps";
}

function formatBeatQuoteRate(metrics: ScorecardDeliveryMetrics | null): string | null {
  if (metrics === null || metrics.fillCount === 0) return null;
  const bps = metrics.beatQuoteRateBps;
  if (bps !== null && Number.isInteger(bps) && bps >= 0 && bps <= 10_000) {
    const tenths = (BigInt(bps) * 10n + 50n) / 100n;
    return `${(tenths / 10n).toString()}.${(tenths % 10n).toString()}%`;
  }
  const ratio = metrics.beatQuoteRate;
  if (ratio !== null && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1) {
    return `${(ratio * 100).toFixed(1)}%`;
  }
  return null;
}

function methodBadgeLabel(method: ReferenceMethod | null): string | null {
  switch (method) {
    case "pair_1s":
    case "usd_1s":
      return "1s candle";
    case "pair_1m":
    case "usd_1m":
      return "1m candle";
    case "prior_trade":
      return "Prior trade";
    default:
      return null;
  }
}

function inferProviderId(row: FillRow, explicit?: ProviderId): ProviderId | null {
  if (explicit !== undefined) return explicit;
  const label = row.venue.label.trim().toLowerCase();
  const match = PROVIDER_PROFILES.find(
    (p) => p.id.toLowerCase() === label || p.name.toLowerCase() === label,
  );
  return match?.id ?? null;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/**
 * Post-trade Execution Scorecard card on `/order/[id]`:
 * 1) Exact-bigint Quoted vs. Landed bps
 * 2) Landed vs. 1s/1m CoinGecko reference bps
 * 3) Pool Volume Participation % (with `/t/[symbol]` link when oversized >= 10%)
 * 4) Executing venue rolling `beatQuoteRate` from `/api/v1/delivery`
 */
export function ExecutionScorecard({
  row,
  provider,
  initialDelivery,
  fetchFn = defaultFetch,
}: ExecutionScorecardProps) {
  const providerId = inferProviderId(row, provider);
  const [delivery, setDelivery] = useState<ScorecardDeliverySummary | null>(
    initialDelivery ?? null,
  );

  useEffect(() => {
    if (initialDelivery !== undefined || providerId === null) return;
    const ctrl = new AbortController();
    void fetchFn(`/api/v1/delivery?provider=${encodeURIComponent(providerId)}`, {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<ScorecardDeliverySummary>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null) setDelivery(body);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [initialDelivery, providerId, fetchFn]);

  const quotedDeltaBps = computeQuotedVsLandedBps(row.stages.quoted, row.stages.landed);
  const before = marketBeforeFill(row);
  const vsMarketWhy =
    before.kind === "pending"
      ? "Pending"
      : before.kind === "unpriced"
        ? unpricedTitle(before.reason)
        : "Unavailable";
  const refMethod = methodBadgeLabel(row.reference?.evidence.method ?? null);
  const poolShareText = formatPoolSharePct(row.poolVolumeSharePct);
  const oversized = isOversizedPoolShare(row.poolVolumeSharePct);
  const depthTarget = oversized ? depthTargetForFill(row) : null;

  const venueMetrics: ScorecardDeliveryMetrics | null =
    delivery === null || providerId === null
      ? null
      : Object.hasOwn(delivery.providers, providerId)
        ? (delivery.providers[providerId] ?? null)
        : null;
  const beatRateText = formatBeatQuoteRate(venueMetrics);
  const venueName =
    providerId !== null ? (providerProfile(providerId)?.name ?? row.venue.label) : row.venue.label;

  return (
    <Card
      title="Execution Scorecard"
      aside={refMethod !== null ? <Badge tone="neutral">{refMethod}</Badge> : undefined}
    >
      <dl className={styles["grid"]} aria-label="Execution Scorecard">
        <div className={styles["metric"]}>
          <dt>Quoted vs. Landed</dt>
          <dd
            className={cx(
              styles["value"],
              quotedDeltaBps !== null && quotedDeltaBps > 0n && styles["positive"],
              quotedDeltaBps !== null && quotedDeltaBps < 0n && styles["negative"],
            )}
          >
            {quotedDeltaBps === null ? (
              <Unknown why="No quoted output recorded" />
            ) : (
              <data value={quotedDeltaBps.toString()}>
                {formatQuotedVsLandedBps(quotedDeltaBps)}
              </data>
            )}
          </dd>
          <dd className={styles["hint"]}>
            {quotedDeltaBps === null
              ? "External swap without UPB quote"
              : quotedDeltaBps >= 0n
                ? "Met or beat quoted output (exact bigint)"
                : "Landed below quoted output (within guard)"}
          </dd>
        </div>

        <div className={styles["metric"]}>
          <dt>Landed vs. Market</dt>
          <dd className={styles["value"]}>
            <Bps value={row.cost.vsMarketCentiBps} why={vsMarketWhy} />
          </dd>
          <dd className={styles["hint"]}>
            {row.reference !== null
              ? `GeckoTerminal ${refMethod ?? "reference"} · ≤ ${row.reference.ageUpperS} s`
              : before.kind === "pending"
                ? "Waiting for final reference candle"
                : vsMarketWhy}
          </dd>
        </div>

        <div className={styles["metric"]}>
          <dt>Pool Volume Participation</dt>
          <dd className={cx(styles["value"], oversized && styles["warn"])}>
            {poolShareText === null ? (
              <Unknown why="No pool candle volume available" />
            ) : (
              <>
                <data value={String(row.poolVolumeSharePct)}>{poolShareText}</data>
                {oversized ? <Badge tone="warn">Oversized</Badge> : null}
              </>
            )}
          </dd>
          <dd className={styles["hint"]}>
            {depthTarget !== null ? (
              <Link href={depthTarget.href} className={styles["depthLink"]}>
                Inspect {depthTarget.symbol} depth ladder →
              </Link>
            ) : poolShareText !== null ? (
              "Trade USD size vs. matched OHLCV candle"
            ) : (
              "Candle volume unavailable or mismatched unit"
            )}
          </dd>
        </div>

        <div className={styles["metric"]}>
          <dt>Venue Beat-Quote Rate</dt>
          <dd className={styles["value"]}>
            {beatRateText === null ? (
              <Unknown why="No verified venue fills recorded yet" />
            ) : (
              <data value={String(venueMetrics?.beatQuoteRateBps ?? "")}>{beatRateText}</data>
            )}
          </dd>
          <dd className={styles["hint"]}>
            {venueMetrics !== null && venueMetrics.fillCount > 0
              ? `${venueName} · ${groupThousands(String(venueMetrics.fillCount))} verified fills`
              : `${venueName} · No fills yet`}
          </dd>
        </div>
      </dl>

      <div className={styles["foot"]}>
        <span>
          {row.reference !== null
            ? "Reference data powered by CoinGecko / GeckoTerminal"
            : "On-chain execution telemetry"}
        </span>
        <span>In-memory metrics only</span>
      </div>
    </Card>
  );
}
