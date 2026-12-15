"use client";

/**
 * Pure URL builders and theme observer for TradingView and GeckoTerminal chart widgets.
 * Strictly validates symbols and base58 Solana pool addresses; fails closed to `null` when
 * a token cannot be mapped safely.
 */
import { isAddress } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import type { ChartRange } from "./types";

export type WidgetTheme = "dark" | "light";

const TV_SYMBOL_MAP: Readonly<Record<string, string>> = {
  SOL: "BINANCE:SOLUSDT",
  WSOL: "BINANCE:SOLUSDT",
  CBBTC: "BINANCE:BTCUSDT",
  WBTC: "BINANCE:BTCUSDT",
  TBTC: "BINANCE:BTCUSDT",
  ZBTC: "BINANCE:BTCUSDT",
  ETH: "BINANCE:ETHUSDT",
  WETH: "BINANCE:ETHUSDT",
  JUP: "BINANCE:JUPUSDT",
  RAY: "BINANCE:RAYUSDT",
  ORCA: "BINANCE:ORCAUSDT",
  BONK: "BINANCE:BONKUSDT",
  WIF: "BINANCE:WIFUSDT",
  JTO: "BINANCE:JTOUSDT",
  PYTH: "BINANCE:PYTHUSDT",
  PENGU: "BINANCE:PENGUUSDT",
  TRUMP: "BINANCE:TRUMPUSDT",
  KMNO: "BINANCE:KMNOUSDT",
  BOME: "BINANCE:BOMEUSDT",
  PNUT: "BINANCE:PNUTUSDT",
  ACT: "BINANCE:ACTUSDT",
  PUMP: "OKX:PUMPUSDT",
  HYPE: "BYBIT:HYPEUSDT",
  ZEC: "BINANCE:ZECUSDT",
  DRIFT: "BYBIT:DRIFTUSDT",
  POPCAT: "BYBIT:POPCATUSDT",
  MEW: "BYBIT:MEWUSDT",
  FARTCOIN: "BYBIT:FARTCOINUSDT",
  MOODENG: "BYBIT:MOODENGUSDT",
  GOAT: "BYBIT:GOATUSDT",
  ONDO: "BINANCE:ONDOUSDT",
  RENDER: "BINANCE:RENDERUSDT",
  HNT: "BYBIT:HNTUSDT",
  LINK: "BINANCE:LINKUSDT",
  PAXG: "BINANCE:PAXGUSDT",
  XAUT: "OKX:XAUTUSDT",
  XAUT0: "OKX:XAUTUSDT",
  MSOL: "COINBASE:MSOLUSD",
  JITOSOL: "BYBIT:JITOSOLUSDT",
  BNSOL: "BINANCE:BNSOLUSDT",
  USDC: "COINBASE:USDCUSD",
  USDT: "BINANCE:USDCUSDT",
  PYUSD: "COINBASE:PYUSDUSD",
  EURC: "COINBASE:EURCUSD",
  AAPLX: "NASDAQ:AAPL",
  MSFTX: "NASDAQ:MSFT",
  GOOGLX: "NASDAQ:GOOGL",
  AMZNX: "NASDAQ:AMZN",
  NVDAX: "NASDAQ:NVDA",
  METAX: "NASDAQ:META",
  TSLAX: "NASDAQ:TSLA",
  SPYX: "AMEX:SPY",
  QQQX: "NASDAQ:QQQ",
  GLDX: "AMEX:GLD",
  MSTRX: "NASDAQ:MSTR",
  CRCLX: "NYSE:CRCL",
  GMEX: "NYSE:GME",
  HOODX: "NASDAQ:HOOD",
  COINX: "NASDAQ:COIN",
  PLTRX: "NASDAQ:PLTR",
};

const TV_INTERVALS: Readonly<Record<ChartRange, string>> = {
  "1H": "1",
  "1D": "15",
  "1W": "60",
  "1M": "240",
  "1Y": "D",
  ALL: "W",
};

const GT_RESOLUTIONS: Readonly<Record<ChartRange, string>> = {
  "1H": "1m",
  "1D": "15m",
  "1W": "1h",
  "1M": "4h",
  "1Y": "1d",
  ALL: "1d",
};

/** Resolves a Solana token symbol to its verified TradingView exchange ticker, or `null`. */
export function resolveTradingViewSymbol(symbol: string): string | null {
  const key = symbol.trim().toUpperCase();
  if (key.length === 0) return null;
  return TV_SYMBOL_MAP[key] ?? null;
}

/** Builds a TradingView `widgetembed` iframe URL for supported tickers, or `null`. */
export function buildTradingViewEmbedUrl(
  symbol: string,
  range: ChartRange,
  theme: WidgetTheme,
): string | null {
  const tvSymbol = resolveTradingViewSymbol(symbol);
  if (tvSymbol === null) return null;
  const qs = new URLSearchParams({
    symbol: tvSymbol,
    interval: TV_INTERVALS[range],
    theme,
    timezone: "Etc/UTC",
    locale: "en",
    hide_top_toolbar: "0",
    hide_legend: "0",
    hide_side_toolbar: "1",
    allow_symbol_change: "0",
    save_image: "0",
    withdateranges: "1",
  });
  qs.set("style", "1");
  return `https://s.tradingview.com/widgetembed/?${qs.toString()}`;
}

/** Builds a GeckoTerminal Solana pool embed iframe URL, failing closed on bad addresses. */
export function buildGeckoTerminalEmbedUrl(
  poolAddress: string | null | undefined,
  range: ChartRange,
  theme: WidgetTheme,
): string | null {
  if (poolAddress === null || poolAddress === undefined || !isAddress(poolAddress)) return null;
  const qs = new URLSearchParams({
    embed: "1",
    info: "0",
    swaps: "0",
    grayscale: "0",
    light_chart: theme === "light" ? "1" : "0",
    chart_type: "price",
    resolution: GT_RESOLUTIONS[range],
  });
  return `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(poolAddress)}?${qs.toString()}`;
}

/** Observes `<html data-theme>` so embedded widgets stay synchronized with Pennysia's theme. */
export function useDocumentTheme(defaultTheme: WidgetTheme = "dark"): WidgetTheme {
  const [theme, setTheme] = useState<WidgetTheme>(defaultTheme);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const read = (): WidgetTheme =>
      document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    setTheme(read());
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  return theme;
}
