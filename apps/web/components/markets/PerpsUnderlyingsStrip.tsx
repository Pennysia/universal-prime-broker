"use client";

import { DASH, MINUS } from "@upb/core/format";
import { useEffect, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { SkeletonCardList } from "../ui/Skeleton";
import styles from "./PerpsUnderlyingsStrip.module.css";
import { formatSignedBps24h, formatSignedPct } from "./perps-cex-format";

export interface PerpsUnderlyingWire {
  readonly symbol: string;
  readonly name: string;
  readonly coinId: string | null;
  readonly globalIndexPriceUsd: number | null;
  readonly globalOpenInterestUsd: number | null;
  readonly globalVolume24hUsd: number | null;
  readonly globalAvgFundingRatePct: number | null;
  readonly globalFundingRate24hBps: number | null;
  readonly globalBasisPct: number | null;
  readonly globalContractsCount: number | null;
  readonly pennysiaVenueCount: number;
  readonly pennysiaVenues: readonly string[];
  readonly pennysiaTotalOpenInterestUsd: number | null;
  readonly pennysiaAvgFundingRateHourlyBps: number | null;
  readonly pennysiaAvgFundingRate24hBps: number | null;
  readonly pennysiaOiSharePct: number | null;
  readonly fundingEdge24hBps: number | null;
  readonly maxLeverage: number | null;
}

export interface PerpsUnderlyingsWire {
  readonly underlyings: readonly PerpsUnderlyingWire[];
  readonly benchmarks: readonly PerpsUnderlyingWire[];
  readonly pennysiaVenueCount: number;
  readonly source: "coingecko" | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
  readonly tierRequired: "analyst" | null;
}

export interface PerpsUnderlyingsStripProps {
  readonly initialData?: PerpsUnderlyingsWire | null;
  readonly fetchFn?: typeof fetch;
  readonly onPreview?: (symbol: string) => void;
}

const BENCHMARK_SYMBOLS = ["SOL", "BTC", "ETH", "JUP"] as const;
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

function formatEdge(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  if (Math.abs(bps) < 0.05) return "0.0 bps/24h vs global";
  if (bps > 0) return `+${bps.toFixed(1)} bps/24h cheaper`;
  return `${MINUS}${Math.abs(bps).toFixed(1)} bps/24h pricier`;
}

function formatShare(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return DASH;
  if (pct < 0.01 && pct > 0) return "<0.01% share";
  return `${pct.toFixed(2)}% share`;
}

/** Compares Pennysia's 10 perp venues' aggregated OI/funding against global CEX+DEX underlyings. */
export function PerpsUnderlyingsStrip({
  initialData,
  fetchFn = defaultFetch,
  onPreview,
}: PerpsUnderlyingsStripProps) {
  const [data, setData] = useState<PerpsUnderlyingsWire | null>(initialData ?? null);
  const [loading, setLoading] = useState(initialData === undefined);

  useEffect(() => {
    if (initialData !== undefined) return;
    const ctrl = new AbortController();
    setLoading(true);
    void fetchFn("/api/v1/perps/underlyings", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<PerpsUnderlyingsWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && Array.isArray(body.underlyings)) {
          setData(body);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [initialData, fetchFn]);

  const rows: readonly PerpsUnderlyingWire[] =
    data === null
      ? []
      : data.benchmarks.length > 0
        ? data.benchmarks
        : BENCHMARK_SYMBOLS.map((sym) => data.underlyings.find((u) => u.symbol === sym)).filter(
            (u): u is PerpsUnderlyingWire => u !== undefined,
          );

  const isAnalystGated =
    !loading && data !== null && (data.tierRequired === "analyst" || data.reason === "plan_error");
  const isUnavailable = !loading && (data === null || data.source === null);

  return (
    <section className={styles["strip"]} aria-labelledby="perps-underlyings-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="perps-underlyings-heading" className={styles["title"]}>
            Global Underlyings Benchmark (SOL · BTC · ETH · JUP)
          </h2>
          <span className={styles["badge"]}>
            {data !== null && data.source !== null
              ? `Pennysia ${data.pennysiaVenueCount}/8 Solana venues vs global CEX+DEX`
              : "Analyst+ Global OI & Funding"}
          </span>
        </div>
        <a
          href="https://www.coingecko.com/en/exchanges/derivatives"
          target="_blank"
          rel="noopener noreferrer"
          className={styles["attribution"]}
        >
          Data provided by CoinGecko
        </a>
      </div>

      {loading ? (
        <SkeletonCardList
          cards={4}
          label="Loading global CEX+DEX underlying OI and funding benchmarks…"
        />
      ) : isAnalystGated ? (
        <p className={styles["notice"]} role="status">
          Global CEX+DEX underlying OI &amp; funding benchmark requires a CoinGecko Analyst+ API
          plan. Pennysia&apos;s live perpetual venues remain active below.
        </p>
      ) : isUnavailable || rows.length === 0 ? (
        <p className={styles["notice"]} role="status">
          Global underlying OI &amp; funding benchmarks are temporarily unavailable
          {data?.reason ? ` (${data.reason})` : ""}. Missing metrics are never synthesized.
        </p>
      ) : (
        <ul className={styles["grid"]}>
          {rows.map((row) => (
            <li key={row.symbol} className={styles["card"]}>
              <div className={styles["cardTop"]}>
                <div className={styles["symGroup"]}>
                  <span className={styles["sym"]}>{row.symbol}</span>
                  <span className={styles["venueMeta"]}>
                    {row.pennysiaVenueCount > 0 ? `${row.pennysiaVenueCount} venues` : "Global ref"}
                  </span>
                </div>
                {onPreview !== undefined ? (
                  <button
                    type="button"
                    className={styles["previewBtn"]}
                    onClick={() => onPreview(row.symbol)}
                  >
                    Preview
                  </button>
                ) : null}
              </div>

              <dl className={styles["metrics"]}>
                <div className={styles["metric"]}>
                  <dt>Global OI</dt>
                  <dd>{formatCompact(row.globalOpenInterestUsd)}</dd>
                </div>
                <div className={styles["metric"]}>
                  <dt>Pennysia OI</dt>
                  <dd>{formatCompact(row.pennysiaTotalOpenInterestUsd)}</dd>
                </div>
                <div className={styles["metric"]}>
                  <dt>Global 24h Fund</dt>
                  <dd>{formatSignedBps24h(row.globalFundingRate24hBps)}</dd>
                </div>
                <div className={styles["metric"]}>
                  <dt>Pennysia 24h Fund</dt>
                  <dd>{formatSignedBps24h(row.pennysiaAvgFundingRate24hBps)}</dd>
                </div>
              </dl>

              <div className={styles["edgeRow"]}>
                <span
                  className={cx(
                    row.fundingEdge24hBps === null
                      ? styles["muted"]
                      : row.fundingEdge24hBps >= 0
                        ? styles["edgePositive"]
                        : styles["edgeNegative"],
                  )}
                >
                  {formatEdge(row.fundingEdge24hBps)}
                </span>
                <span className={styles["muted"]}>
                  {row.pennysiaOiSharePct !== null
                    ? formatShare(row.pennysiaOiSharePct)
                    : row.globalBasisPct !== null
                      ? `Basis ${formatSignedPct(row.globalBasisPct, 2)}`
                      : DASH}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
