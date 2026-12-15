"use client";

import { DASH, groupThousands, MINUS } from "@upb/core/format";
import Link from "next/link";
import { useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Screener.module.css";
import { type ExecutionRealityData, fetchExecutionReality } from "./screener-execution";

export interface ScreenerExecutionCheckProps {
  readonly mint: string | null;
  readonly tradeHref: string | null;
  readonly fetchFn?: typeof fetch;
  readonly initialData?: ExecutionRealityData | null;
}

function formatImpactBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return "Unquoted";
  const rounded = Math.round(bps);
  if (rounded < 0) return `${MINUS}${groupThousands(String(Math.abs(rounded)))} bps`;
  return `${groupThousands(String(rounded))} bps`;
}

function formatSignedBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  const rounded = Math.trunc(bps);
  if (rounded > 0) return `+${groupThousands(String(rounded))} bps`;
  if (rounded < 0) return `${MINUS}${groupThousands(String(Math.abs(rounded)))} bps`;
  return "0 bps";
}

function impactToneClass(bps: number | null): string {
  if (bps === null) return styles["mutedText"] ?? "";
  if (bps <= 25) return styles["execGood"] ?? "";
  if (bps <= 150) return styles["execWarn"] ?? "";
  return styles["execBad"] ?? "";
}

/** Lazy "Execution Reality Check" card inside `ScreenerRiskDrawer` (depth + venue delivery). */
export function ScreenerExecutionCheck({
  mint,
  tradeHref,
  fetchFn = fetch,
  initialData,
}: ScreenerExecutionCheckProps) {
  const [data, setData] = useState<ExecutionRealityData | null>(initialData ?? null);
  const [loading, setLoading] = useState<boolean>(initialData === undefined && mint !== null);

  useEffect(() => {
    if (initialData !== undefined) {
      setData(initialData);
      setLoading(false);
      return;
    }
    if (mint === null) {
      setData(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    void fetchExecutionReality(mint, fetchFn, ctrl.signal).then((result) => {
      if (ctrl.signal.aborted) return;
      setData(result);
      setLoading(false);
    });
    return () => ctrl.abort();
  }, [mint, fetchFn, initialData]);

  return (
    <section className={styles["execCard"]} aria-label="Execution Reality Check">
      <div className={styles["execHead"]}>
        <strong className={styles["execTitle"]}>Execution Reality Check</strong>
        {tradeHref !== null ? (
          <Link href={tradeHref} className={styles["execTradeBtn"]}>
            Trade on Pennysia →
          </Link>
        ) : null}
      </div>

      {mint === null ? (
        <span className={styles["subMeta"]}>
          Token mint unavailable — cannot verify live spot execution depth.
        </span>
      ) : loading ? (
        <span className={styles["subMeta"]}>
          Checking live $1k / $10k spot depth &amp; venue delivery reliability…
        </span>
      ) : data === null ? (
        <span className={styles["subMeta"]}>Execution depth unavailable for this token.</span>
      ) : (
        <>
          <div className={styles["execGrid"]}>
            <div className={styles["execMetric"]}>
              <span className={styles["execLabel"]}>$1k impact</span>
              <span className={cx(styles["execVal"], impactToneClass(data.impact1kBps))}>
                {formatImpactBps(data.impact1kBps)}
              </span>
            </div>

            <div className={styles["execMetric"]}>
              <span className={styles["execLabel"]}>$10k impact</span>
              <span className={cx(styles["execVal"], impactToneClass(data.impact10kBps))}>
                {formatImpactBps(data.impact10kBps)}
              </span>
            </div>

            <div className={styles["execMetric"]}>
              <span className={styles["execLabel"]}>Winning venue</span>
              <span
                className={cx(
                  styles["execVal"],
                  data.winningVenueName === null && styles["mutedText"],
                )}
              >
                {data.winningVenueName ?? "Unquoted"}
              </span>
            </div>

            <div className={styles["execMetric"]}>
              <span className={styles["execLabel"]}>Delivery reliability</span>
              {data.delivery !== null ? (
                <span className={styles["execVal"]}>
                  {data.delivery.beatQuoteRatePct !== null
                    ? `${data.delivery.beatQuoteRatePct.toFixed(1)}% beat quote`
                    : DASH}
                  {" · "}
                  {formatSignedBps(data.delivery.medianLandedVsQuotedBps)} median
                  {` (${groupThousands(String(data.delivery.fillCount))} ${
                    data.delivery.fillCount === 1 ? "fill" : "fills"
                  })`}
                </span>
              ) : (
                <span className={styles["subMeta"]}>
                  {data.deliveryReason ?? "Delivery reliability unavailable"}
                </span>
              )}
            </div>
          </div>

          {data.depthReason !== null ? (
            <span className={styles["execNote"]}>{data.depthReason}.</span>
          ) : null}
        </>
      )}
    </section>
  );
}
