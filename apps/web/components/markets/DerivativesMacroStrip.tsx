"use client";

import { DASH } from "@upb/core/format";
import { DerivativesContractsMatrix } from "./DerivativesContractsMatrix";
import styles from "./DerivativesMacroStrip.module.css";
import { useDerivativesMacro } from "./perps-cex-format";
import type {
  DerivativesExchangeRow,
  DerivativesMacroWire,
  DerivativesTickerRow,
  PerpsMarket,
} from "./types";

export type { DerivativesExchangeRow, DerivativesMacroWire, DerivativesTickerRow };

export interface DerivativesMacroStripProps {
  readonly initialData?: DerivativesMacroWire | null;
  readonly fetchFn?: typeof fetch;
  readonly marketsBySymbol?: Readonly<Record<string, readonly PerpsMarket[]>>;
  readonly onPreview?: (symbol: string) => void;
  readonly nowMs?: number;
}

const MAX_EXCHANGES = 6;

function formatBtcCompact(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return DASH;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M BTC`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K BTC`;
  return `${value.toFixed(0)} BTC`;
}

/** Global CEX derivatives benchmark strip + full 40-contract CEX-vs-Onchain matrix on `/perps`. */
export function DerivativesMacroStrip({
  initialData,
  fetchFn,
  marketsBySymbol,
  onPreview,
  nowMs,
}: DerivativesMacroStripProps) {
  const { data, loading } = useDerivativesMacro(initialData, fetchFn);
  const exchanges = (data?.exchanges ?? []).slice(0, MAX_EXCHANGES);
  const tickers = data?.tickers ?? [];
  const effectiveNow = nowMs ?? data?.observedAt ?? Date.now();
  const hasAny = exchanges.length > 0 || tickers.length > 0;

  return (
    <section className={styles["strip"]} aria-labelledby="derivatives-macro-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="derivatives-macro-heading" className={styles["title"]}>
            Global CEX vs. Onchain derivatives radar
          </h2>
          <span className={styles["badge"]}>
            {tickers.length > 0 ? `${tickers.length} CEX contracts` : "CEX OI & funding"}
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
                        {ex.perpetualsCount !== null ? `${ex.perpetualsCount} perps` : DASH}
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
            <DerivativesContractsMatrix
              tickers={tickers}
              observedAt={data?.observedAt ?? null}
              nowMs={effectiveNow}
              {...(marketsBySymbol === undefined ? {} : { marketsBySymbol })}
              {...(onPreview === undefined ? {} : { onPreview })}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}
