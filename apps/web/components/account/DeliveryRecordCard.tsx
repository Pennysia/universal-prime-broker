"use client";

import { DASH, groupThousands, MINUS } from "@upb/core/format";
import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { providerPath, providerProfile } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { Badge } from "../ui/Badge";
import styles from "./Account.module.css";
import type { DeliveryMetricsWire, DeliverySummaryWire } from "./account-api";

export interface DeliveryRecordCardProps {
  /** Optional provider filter for `/providers/[id]`; omit for global platform track record. */
  readonly provider?: ProviderId;
  readonly initialSummary?: DeliverySummaryWire;
  readonly fetchFn?: typeof fetch;
}

const EMPTY_METRICS: DeliveryMetricsWire = {
  fillCount: 0,
  medianLandedVsQuotedBps: null,
  p95LandedVsQuotedBps: null,
  positiveSlippageRateBps: null,
  beatQuoteRateBps: null,
  positiveSlippageRate: null,
  beatQuoteRate: null,
};

function formatSignedBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  const rounded = Math.trunc(bps);
  if (rounded > 0) return `+${groupThousands(String(rounded))} bps`;
  if (rounded < 0) return `${MINUS}${groupThousands(String(Math.abs(rounded)))} bps`;
  return "0 bps";
}

/** Formats an integer basis-point share (0..10000) as a 1-decimal percentage using bigint math. */
function formatRateFromBps(rateBps: number | null): string {
  if (rateBps === null || !Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    return DASH;
  }
  const tenths = (BigInt(rateBps) * 10n + 50n) / 100n;
  const whole = tenths / 10n;
  const frac = tenths % 10n;
  return `${whole.toString()}.${frac.toString()}%`;
}

function selectMetrics(summary: DeliverySummaryWire, provider?: ProviderId): DeliveryMetricsWire {
  if (provider === undefined) return summary.global;
  if (Object.hasOwn(summary.providers, provider)) {
    return summary.providers[provider] ?? EMPTY_METRICS;
  }
  return EMPTY_METRICS;
}

function deltaToneClass(bps: number | null): string | undefined {
  if (bps === null) return undefined;
  if (bps > 0) return styles["metricPositive"];
  if (bps < 0) return styles["metricNegative"];
  return undefined;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Execution accuracy card wired to `/api/v1/delivery`; explicit empty state when 0 fills landed. */
export function DeliveryRecordCard({
  provider,
  initialSummary,
  fetchFn = defaultFetch,
}: DeliveryRecordCardProps) {
  const [summary, setSummary] = useState<DeliverySummaryWire | null>(initialSummary ?? null);
  const [loading, setLoading] = useState<boolean>(initialSummary === undefined);
  const [error, setError] = useState<string | null>(null);

  const loadDelivery = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const url =
          provider === undefined
            ? "/api/v1/delivery"
            : `/api/v1/delivery?provider=${encodeURIComponent(provider)}`;
        const res = await fetchFn(url, signal === undefined ? undefined : { signal });
        if (!res.ok) throw new Error("Could not load delivery track record.");
        const body = (await res.json()) as DeliverySummaryWire;
        if (signal?.aborted) return;
        setSummary(body);
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load delivery track record.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [provider, fetchFn],
  );

  useEffect(() => {
    if (initialSummary !== undefined) return;
    const ctrl = new AbortController();
    void loadDelivery(ctrl.signal);
    return () => ctrl.abort();
  }, [initialSummary, loadDelivery]);

  const providerName =
    provider === undefined ? null : (providerProfile(provider)?.name ?? provider);
  const title =
    providerName === null ? "Delivery track record" : `${providerName} delivery track record`;
  const metrics = summary === null ? null : selectMetrics(summary, provider);
  const providerRows =
    provider === undefined && summary !== null
      ? Object.entries(summary.providers)
          .filter(([, m]) => m.fillCount > 0)
          .sort((a, b) => b[1].fillCount - a[1].fillCount)
      : [];

  return (
    <section className={styles["card"]} aria-label={title}>
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 className={styles["cardTitle"]}>{title}</h2>
          <Badge tone="neutral">{providerName ?? "All providers"}</Badge>
        </div>
      </div>

      {error !== null ? (
        <div className={styles["emptyState"]} role="alert">
          <p className={styles["emptyTitle"]}>{error}</p>
          <div className={styles["actions"]}>
            <button
              type="button"
              className={styles["ghostBtn"]}
              onClick={() => void loadDelivery()}
            >
              Retry
            </button>
          </div>
        </div>
      ) : loading ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyBody"]}>Loading execution accuracy metrics…</p>
        </div>
      ) : metrics === null || metrics.fillCount === 0 ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyTitle"]}>No landed fills tracked yet</p>
          <p className={styles["emptyBody"]}>
            Landed-vs-quoted delivery accuracy appears here once swaps settle on-chain. We never
            estimate or synthesize missing execution stats.
          </p>
        </div>
      ) : (
        <>
          <dl className={styles["metricGrid"]}>
            <div className={styles["metric"]}>
              <dt>Fills tracked</dt>
              <dd className={styles["metricValue"]}>{groupThousands(String(metrics.fillCount))}</dd>
              <dd className={styles["metricHint"]}>Settled swaps measured on-chain</dd>
            </div>
            <div className={styles["metric"]}>
              <dt>Median landed vs. quoted</dt>
              <dd
                className={cx(
                  styles["metricValue"],
                  deltaToneClass(metrics.medianLandedVsQuotedBps),
                )}
              >
                {formatSignedBps(metrics.medianLandedVsQuotedBps)}
              </dd>
              <dd className={styles["metricHint"]}>Positive means landed above quote</dd>
            </div>
            <div className={styles["metric"]}>
              <dt>P95 landed vs. quoted</dt>
              <dd
                className={cx(styles["metricValue"], deltaToneClass(metrics.p95LandedVsQuotedBps))}
              >
                {formatSignedBps(metrics.p95LandedVsQuotedBps)}
              </dd>
              <dd className={styles["metricHint"]}>95th-percentile delivery delta</dd>
            </div>
            <div className={styles["metric"]}>
              <dt>Beat-quote rate</dt>
              <dd className={styles["metricValue"]}>
                {formatRateFromBps(metrics.beatQuoteRateBps)}
              </dd>
              <dd className={styles["metricHint"]}>Fills landing at or above quoted output</dd>
            </div>
          </dl>

          {providerRows.length > 0 ? (
            <div className={styles["tableWrap"]}>
              <table className={styles["table"]}>
                <thead>
                  <tr>
                    <th scope="col">Provider</th>
                    <th scope="col" className={styles["numeric"]}>
                      Fills
                    </th>
                    <th scope="col" className={styles["numeric"]}>
                      Median delta
                    </th>
                    <th scope="col" className={styles["numeric"]}>
                      P95 delta
                    </th>
                    <th scope="col" className={styles["numeric"]}>
                      Beat-quote rate
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {providerRows.map(([id, row]) => {
                    const name = providerProfile(id)?.name ?? id;
                    return (
                      <tr key={id}>
                        <td>
                          <Link href={providerPath(id)} className={styles["orderLink"]}>
                            {name}
                          </Link>
                        </td>
                        <td className={styles["numeric"]}>
                          {groupThousands(String(row.fillCount))}
                        </td>
                        <td
                          className={cx(
                            styles["numeric"],
                            deltaToneClass(row.medianLandedVsQuotedBps),
                          )}
                        >
                          {formatSignedBps(row.medianLandedVsQuotedBps)}
                        </td>
                        <td
                          className={cx(
                            styles["numeric"],
                            deltaToneClass(row.p95LandedVsQuotedBps),
                          )}
                        >
                          {formatSignedBps(row.p95LandedVsQuotedBps)}
                        </td>
                        <td className={styles["numeric"]}>
                          {formatRateFromBps(row.beatQuoteRateBps)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
