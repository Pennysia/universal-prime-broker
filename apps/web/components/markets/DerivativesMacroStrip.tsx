"use client";

import { useEffect, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./DerivativesMacroStrip.module.css";

export interface DerivativesExchangeRow {
  readonly id: string;
  readonly name: string;
  readonly openInterestBtc: number | null;
  readonly tradeVolume24hBtc: number | null;
  readonly perpetualsCount: number | null;
  readonly futuresCount: number | null;
  readonly yearEstablished: number | null;
  readonly image: string | null;
}

export interface DerivativesTickerRow {
  readonly market: string;
  readonly symbol: string;
  readonly indexId: string | null;
  readonly priceUsd: number | null;
  readonly priceChange24hPct: number | null;
  readonly fundingRatePct: number | null;
  readonly openInterestUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly basisPct: number | null;
  readonly spreadPct: number | null;
}

export interface DerivativesMacroWire {
  readonly exchanges: readonly DerivativesExchangeRow[];
  readonly tickers: readonly DerivativesTickerRow[];
  readonly observedAt: number;
}

export interface DerivativesMacroStripProps {
  readonly initialData?: DerivativesMacroWire | null;
  readonly fetchFn?: typeof fetch;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const MAX_EXCHANGES = 6;
const MAX_TICKERS = 6;

function formatBtcCompact(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M BTC`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K BTC`;
  return `${value.toFixed(0)} BTC`;
}

function formatSignedPct(value: number | null, digits = 3): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(digits)}%`;
}

/** Global derivatives benchmark strip (top 6 exchanges + top 6 perp contracts by OI) on `/perps`. */
export function DerivativesMacroStrip({
  initialData,
  fetchFn = defaultFetch,
}: DerivativesMacroStripProps) {
  const [data, setData] = useState<DerivativesMacroWire | null>(initialData ?? null);
  const [loading, setLoading] = useState(initialData === undefined);

  useEffect(() => {
    if (initialData !== undefined) return;
    const ctrl = new AbortController();
    setLoading(true);
    void fetchFn("/api/v1/market/derivatives", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<DerivativesMacroWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && Array.isArray(body.exchanges)) {
          setData(body);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [initialData, fetchFn]);

  const exchanges = (data?.exchanges ?? []).slice(0, MAX_EXCHANGES);
  const tickers = (data?.tickers ?? []).slice(0, MAX_TICKERS);
  const hasAny = exchanges.length > 0 || tickers.length > 0;

  return (
    <section className={styles["strip"]} aria-labelledby="derivatives-macro-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="derivatives-macro-heading" className={styles["title"]}>
            Global derivatives benchmark
          </h2>
          <span className={styles["badge"]}>CEX OI &amp; funding</span>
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

      {!hasAny ? (
        <p className={styles["empty"]}>
          {loading
            ? "Loading global derivatives exchanges and perpetual benchmarks…"
            : "Global derivatives benchmark is temporarily unavailable. Missing metrics are never synthesized."}
        </p>
      ) : (
        <div className={styles["rows"]}>
          {exchanges.length > 0 ? (
            <div className={styles["subSection"]}>
              <span className={styles["subLabel"]}>Top 6 global derivatives exchanges</span>
              <ul className={styles["exGrid"]}>
                {exchanges.map((ex) => (
                  <li key={ex.id} className={styles["exCard"]}>
                    <div className={styles["exTop"]}>
                      <span className={styles["exName"]}>{ex.name}</span>
                      <span className={styles["exCount"]}>
                        {ex.perpetualsCount !== null ? `${ex.perpetualsCount} perps` : "—"}
                      </span>
                    </div>
                    <div className={styles["exMetrics"]}>
                      <div className={styles["metricCol"]}>
                        <span className={styles["metricLabel"]}>OI</span>
                        <span className={styles["metricVal"]}>
                          {formatBtcCompact(ex.openInterestBtc)}
                        </span>
                      </div>
                      <div className={styles["metricCol"]}>
                        <span className={styles["metricLabel"]}>24h Vol</span>
                        <span className={styles["metricVal"]}>
                          {formatBtcCompact(ex.tradeVolume24hBtc)}
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {tickers.length > 0 ? (
            <div className={styles["subSection"]}>
              <span className={styles["subLabel"]}>Top 6 global perpetual contracts by OI</span>
              <ul className={styles["tkGrid"]}>
                {tickers.map((tk) => {
                  const fundTone =
                    tk.fundingRatePct !== null && tk.fundingRatePct > 0
                      ? styles["positive"]
                      : tk.fundingRatePct !== null && tk.fundingRatePct < 0
                        ? styles["negative"]
                        : undefined;
                  return (
                    <li key={`${tk.market}-${tk.symbol}`} className={styles["tkCard"]}>
                      <div className={styles["exTop"]}>
                        <span className={styles["tkSym"]}>{tk.symbol}</span>
                        <span className={styles["tkMarket"]}>{tk.market}</span>
                      </div>
                      <div className={styles["tkMetrics"]}>
                        <div className={styles["metricCol"]}>
                          <span className={styles["metricLabel"]}>Funding</span>
                          <span className={cx(styles["metricVal"], fundTone)}>
                            {formatSignedPct(tk.fundingRatePct, 4)}
                          </span>
                        </div>
                        <div className={styles["metricCol"]}>
                          <span className={styles["metricLabel"]}>Basis</span>
                          <span className={styles["metricVal"]}>
                            {formatSignedPct(tk.basisPct, 2)}
                          </span>
                        </div>
                        <div className={styles["metricCol"]}>
                          <span className={styles["metricLabel"]}>OI</span>
                          <span className={styles["metricVal"]}>
                            {formatCompact(tk.openInterestUsd)}
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
