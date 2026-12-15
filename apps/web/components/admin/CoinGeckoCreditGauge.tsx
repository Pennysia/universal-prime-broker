"use client";

import type { AdminCoinGeckoKeyInfo } from "@upb/core/contract/admin";
import { DASH, groupThousands } from "@upb/core/format";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";

export interface CoinGeckoCreditGaugeProps {
  readonly keyInfo: AdminCoinGeckoKeyInfo | null | undefined;
  readonly tier: string;
}

export interface CreditBurnStats {
  readonly available: boolean;
  readonly used: number | null;
  readonly remaining: number | null;
  readonly credit: number | null;
  readonly consumedPct: number | null;
  readonly barWidth: number;
  readonly tone: "up" | "warn" | "down" | "neutral";
}

/** Pure credit-burn math; fails closed whenever monthly credit or usage is missing/<=0. */
export function computeCreditBurn(
  keyInfo: AdminCoinGeckoKeyInfo | null | undefined,
): CreditBurnStats {
  if (keyInfo == null) {
    return {
      available: false,
      used: null,
      remaining: null,
      credit: null,
      consumedPct: null,
      barWidth: 0,
      tone: "neutral",
    };
  }
  const credit = keyInfo.monthlyCallCredit;
  if (credit === null || !Number.isFinite(credit) || credit <= 0) {
    return {
      available: false,
      used: keyInfo.currentTotalMonthlyCalls,
      remaining: keyInfo.currentRemainingMonthlyCalls,
      credit: null,
      consumedPct: null,
      barWidth: 0,
      tone: "neutral",
    };
  }
  const used =
    keyInfo.currentTotalMonthlyCalls ??
    (keyInfo.currentRemainingMonthlyCalls !== null
      ? Math.max(0, credit - keyInfo.currentRemainingMonthlyCalls)
      : null);
  const remaining =
    keyInfo.currentRemainingMonthlyCalls ?? (used !== null ? Math.max(0, credit - used) : null);
  if (used === null || remaining === null) {
    return {
      available: false,
      used,
      remaining,
      credit,
      consumedPct: null,
      barWidth: 0,
      tone: "neutral",
    };
  }
  const rawPct = (used / credit) * 100;
  const clamped = Math.min(100, Math.max(0, rawPct));
  const consumedPct = Math.round(clamped * 10) / 10;
  const tone: CreditBurnStats["tone"] =
    consumedPct >= 90 ? "down" : consumedPct >= 75 ? "warn" : "up";
  return {
    available: true,
    used,
    remaining,
    credit,
    consumedPct,
    barWidth: clamped,
    tone,
  };
}

function fmtCount(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return DASH;
  return groupThousands(String(Math.max(0, Math.trunc(n))));
}

function formatObservedUtc(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, " UTC");
}

/**
 * Live CoinGecko `/key` Credit Burn Gauge (pure SVG bar with attributes, zero inline styles).
 * Renders remaining monthly credits, % consumed, and rate-limit tier on Analyst/Pro;
 * degrades cleanly on keyless/demo without synthesizing usage numbers.
 */
export function CoinGeckoCreditGauge({ keyInfo, tier }: CoinGeckoCreditGaugeProps) {
  const burn = computeCreditBurn(keyInfo);
  const planLabel = keyInfo?.plan ?? tier;
  const rpmLabel =
    keyInfo?.rateLimitPerMin != null ? `${fmtCount(keyInfo.rateLimitPerMin)} req/min` : DASH;
  const pillClass =
    burn.tone === "down"
      ? styles["pillDown"]
      : burn.tone === "warn"
        ? styles["pillWarn"]
        : burn.tone === "up"
          ? styles["pillUp"]
          : styles["pillNeutral"];
  const barFillClass =
    burn.tone === "down"
      ? styles["gaugeFillDown"]
      : burn.tone === "warn"
        ? styles["gaugeFillWarn"]
        : styles["gaugeFillUp"];

  return (
    <section className={styles["surfaceCard"]} aria-label="CoinGecko credit burn gauge">
      <div className={styles["cardHeader"]}>
        <div>
          <h2>CoinGecko Monthly Credit Burn</h2>
          <p className={styles["cardSub"]}>
            Live in-memory <code>/key</code> quota telemetry · never persisted to disk
          </p>
        </div>
        <div className={styles["fieldLabelRow"]}>
          <span className={cx(styles["pill"], pillClass)}>
            {planLabel}
            {keyInfo?.rateLimitPerMin != null ? ` · ${rpmLabel}` : ""}
          </span>
          {keyInfo != null ? (
            <time
              className={styles["metaTag"]}
              dateTime={new Date(keyInfo.observedAt).toISOString()}
            >
              {formatObservedUtc(keyInfo.observedAt)}
            </time>
          ) : null}
        </div>
      </div>

      {!burn.available || burn.consumedPct === null ? (
        <div className={styles["gaugeUnavailable"]}>
          <span>
            Live monthly credit telemetry is unavailable on the <strong>{tier}</strong> tier.
            Configure an Analyst or Pro API key to monitor live quota burn.
          </span>
          <span className={styles["metaTag"]}>{DASH}</span>
        </div>
      ) : (
        <div className={styles["gaugeBody"]}>
          <div className={styles["gaugeBarRow"]}>
            <svg
              className={styles["gaugeSvg"]}
              viewBox="0 0 100 10"
              preserveAspectRatio="none"
              role="img"
              aria-label={`CoinGecko monthly credit burn: ${burn.consumedPct.toFixed(1)}% consumed`}
            >
              <rect x="0" y="0" width="100" height="10" rx="5" className={styles["gaugeTrack"]} />
              <rect x="0" y="0" width={burn.barWidth} height="10" rx="5" className={barFillClass} />
            </svg>
            <span className={styles["gaugePct"]}>{burn.consumedPct.toFixed(1)}%</span>
          </div>

          <dl className={styles["gaugeStats"]}>
            <div className={styles["envCard"]}>
              <dt className={styles["envLabel"]}>Remaining Monthly Credits</dt>
              <dd className={styles["envVal"]}>{fmtCount(burn.remaining)}</dd>
            </div>
            <div className={styles["envCard"]}>
              <dt className={styles["envLabel"]}>Consumed / Monthly Quota</dt>
              <dd className={styles["envVal"]}>
                {fmtCount(burn.used)} / {fmtCount(burn.credit)}
              </dd>
            </div>
            <div className={styles["envCard"]}>
              <dt className={styles["envLabel"]}>Rate Limit Tier</dt>
              <dd className={styles["envVal"]}>{rpmLabel}</dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  );
}
