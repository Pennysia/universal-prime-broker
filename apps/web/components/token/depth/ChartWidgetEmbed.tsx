"use client";

/**
 * Sandboxed iframe wrapper for TradingView and GeckoTerminal chart widgets on `/t/[symbol]`.
 * Automatically syncs light/dark theme, resolves the top Solana pool address for GeckoTerminal when
 * needed, and offers one-click fallbacks when a long-tail token has no TradingView listing.
 */
import { isAddress } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import {
  buildGeckoTerminalEmbedUrl,
  buildTradingViewEmbedUrl,
  resolveTradingViewSymbol,
  useDocumentTheme,
  type WidgetTheme,
} from "./chart-widgets";
import styles from "./Depth.module.css";
import type { ChartEngine, ChartRange, TokenPoolsResponse } from "./types";

export interface ChartWidgetEmbedProps {
  readonly engine: "tradingview" | "geckoterminal";
  readonly mint: string;
  readonly symbol: string;
  readonly range: ChartRange;
  readonly poolAddress: string | null;
  readonly onSwitchEngine: (next: ChartEngine) => void;
  readonly initialTheme?: WidgetTheme;
}

export function ChartWidgetEmbed({
  engine,
  mint,
  symbol,
  range,
  poolAddress,
  onSwitchEngine,
  initialTheme = "dark",
}: ChartWidgetEmbedProps) {
  const theme = useDocumentTheme(initialTheme);
  const [resolvedPool, setResolvedPool] = useState<string | null>(
    poolAddress !== null && isAddress(poolAddress) ? poolAddress : null,
  );
  const [loadingPool, setLoadingPool] = useState<boolean>(
    engine === "geckoterminal" && (poolAddress === null || !isAddress(poolAddress)),
  );

  useEffect(() => {
    if (poolAddress !== null && isAddress(poolAddress)) {
      setResolvedPool(poolAddress);
      setLoadingPool(false);
      return;
    }
    if (engine !== "geckoterminal") return;
    let active = true;
    const ctrl = new AbortController();
    setLoadingPool(true);
    fetch(`/api/v1/tokens/${encodeURIComponent(mint)}/pools`, {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<TokenPoolsResponse>) : null))
      .then((body) => {
        if (!active) return;
        const topPool = body?.pools[0]?.address ?? null;
        setResolvedPool(topPool !== null && isAddress(topPool) ? topPool : null);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingPool(false);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [engine, mint, poolAddress]);

  if (engine === "tradingview") {
    const tvSymbol = resolveTradingViewSymbol(symbol);
    const src = buildTradingViewEmbedUrl(symbol, range, theme);
    if (src === null || tvSymbol === null) {
      return (
        <div className={styles["emptyPlot"]} role="status">
          <span>TradingView chart is not listed for {symbol}.</span>
          <span className={styles["emptyReason"]}>
            Switch to GeckoTerminal for live on-chain Solana pool candles or back to Pennysia.
          </span>
          <div className={styles["widgetFallbackActions"]}>
            <button
              type="button"
              className={styles["retryBtn"]}
              onClick={() => onSwitchEngine("geckoterminal")}
            >
              Open GeckoTerminal chart
            </button>
            <button
              type="button"
              className={styles["retryBtn"]}
              onClick={() => onSwitchEngine("pennysia")}
            >
              Back to Pennysia
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className={styles["widgetWrap"]}>
        <iframe
          key={src}
          src={src}
          title={`${symbol} TradingView chart (${tvSymbol})`}
          className={styles["widgetFrame"]}
          loading="lazy"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-popups"
        />
        <div className={styles["widgetFoot"]}>
          <span>Ticker: {tvSymbol}</span>
          <span>Widget provided by TradingView</span>
        </div>
      </div>
    );
  }

  const geckoSrc = buildGeckoTerminalEmbedUrl(resolvedPool, range, theme);
  if (geckoSrc === null) {
    return (
      <div className={styles["emptyPlot"]} role="status">
        <span>
          {loadingPool
            ? `Finding top ${symbol} Solana pool on GeckoTerminal…`
            : `No active Solana pool found on GeckoTerminal for ${symbol}.`}
        </span>
        {!loadingPool ? (
          <button
            type="button"
            className={styles["retryBtn"]}
            onClick={() => onSwitchEngine("pennysia")}
          >
            Back to Pennysia
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className={styles["widgetWrap"]}>
      <iframe
        key={geckoSrc}
        src={geckoSrc}
        title={`${symbol} GeckoTerminal live pool chart`}
        className={styles["widgetFrame"]}
        loading="lazy"
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-popups"
      />
      <div className={styles["widgetFoot"]}>
        <span>Live on-chain Solana pool</span>
        <a
          href={`https://www.geckoterminal.com/solana/pools/${encodeURIComponent(resolvedPool ?? "")}`}
          target="_blank"
          rel="noopener noreferrer"
          className={styles["widgetExtLink"]}
        >
          Open on GeckoTerminal ↗
        </a>
      </div>
    </div>
  );
}
