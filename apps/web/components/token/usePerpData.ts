"use client";

import type { Wallet } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import { clampLeverage, LEVERAGE_MIN } from "./LeverageControl";
import type { PerpOrderType, PerpTimeInForce } from "./perp-tpsl-math";
import {
  fetchPerpsMarketsCached,
  type PerpsAccountPayload,
  type PerpsMarketItem,
  type PerpsPositionItem,
  parsePositiveDecimal,
  perpSymbolFor,
} from "./provider-groups";

/** Known major perp symbols used as SSR hint before live /api/v1/perps/markets hydrates. */
const KNOWN_PERP_SYMBOLS: ReadonlySet<string> = new Set([
  "SOL",
  "BTC",
  "ETH",
  "JUP",
  "WIF",
  "BONK",
  "KBONK",
  "RAY",
  "JTO",
  "PYTH",
  "PUMP",
  "HYPE",
  "FARTCOIN",
  "PENGU",
  "TRUMP",
  "ZEC",
  "ORCA",
  "RENDER",
  "LINK",
  "AAVE",
  "UNI",
  "ENA",
  "CRV",
  "DOGE",
  "SUI",
  "XRP",
  "BNB",
  "AVAX",
  "ADA",
  "NEAR",
  "TAO",
  "VIRTUAL",
  "ARB",
  "LTC",
  "WLD",
  "PEPE",
  "KPEPE",
  "SHIB",
  "KSHIB",
  "PAXG",
  "NVDA",
  "TSLA",
  "AMZN",
  "AMD",
  "GOOGL",
  "META",
  "HOOD",
  "CRCL",
  "MSTR",
  "QQQ",
  "SP500",
  "XAU",
  "XAG",
]);

export function isKnownPerpSymbol(symbol: string): boolean {
  return KNOWN_PERP_SYMBOLS.has(perpSymbolFor(symbol));
}

/** Local state bundle for Perps order type (Market/Limit), TIF, and optional TP/SL prices. */
export function usePerpOrderMode() {
  const [orderType, setOrderType] = useState<PerpOrderType>("market");
  const [limitPriceUsd, setLimitPriceUsd] = useState("");
  const [tif, setTif] = useState<PerpTimeInForce>("GTC");
  const [takeProfitPriceUsd, setTakeProfitPriceUsd] = useState("");
  const [stopLossPriceUsd, setStopLossPriceUsd] = useState("");
  return {
    orderType,
    setOrderType,
    limitPriceUsd,
    setLimitPriceUsd,
    tif,
    setTif,
    takeProfitPriceUsd,
    setTakeProfitPriceUsd,
    stopLossPriceUsd,
    setStopLossPriceUsd,
  };
}

/** Loads available perp markets for a token and hydrates `?leverage=N` on mount. */
export function usePerpMarkets(
  perpSymbol: string,
  onHydrateLeverage: (next: number) => void,
): {
  readonly markets: readonly PerpsMarketItem[];
  readonly maxLeverage: number;
  readonly hasPerps: boolean;
} {
  const [markets, setMarkets] = useState<readonly PerpsMarketItem[]>([]);
  const [maxLeverage, setMaxLeverage] = useState(LEVERAGE_MIN);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchPerpsMarketsCached().then((payload) => {
      if (!active || payload === null) return;
      const list = payload.marketsBySymbol[perpSymbol] ?? [];
      setMarkets(list);
      const top = list.reduce((acc, m) => Math.max(m.maxLeverage, acc), LEVERAGE_MIN);
      setMaxLeverage(top);
      setLoaded(true);
      if (top > LEVERAGE_MIN && typeof window !== "undefined") {
        const rawLev = new URLSearchParams(window.location.search).get("leverage");
        const parsed = rawLev ? parsePositiveDecimal(rawLev) : null;
        if (parsed !== null && parsed > LEVERAGE_MIN) {
          onHydrateLeverage(clampLeverage(parsed, top));
        }
      }
    });
    return () => {
      active = false;
    };
  }, [perpSymbol, onHydrateLeverage]);

  const hasPerps = loaded
    ? markets.length > 0 && maxLeverage > LEVERAGE_MIN
    : isKnownPerpSymbol(perpSymbol);

  return { markets, maxLeverage, hasPerps };
}

/** Fetches the connected wallet's live open perp positions for a single symbol. */
export function usePerpPositions(
  perpSymbol: string,
  leverage: number,
  walletAddress: Wallet | null,
  refreshNonce: number,
): readonly PerpsPositionItem[] {
  const [positions, setPositions] = useState<readonly PerpsPositionItem[]>([]);

  useEffect(() => {
    if (refreshNonce < 0 || leverage <= LEVERAGE_MIN || walletAddress === null) {
      setPositions([]);
      return;
    }
    const controller = new AbortController();
    const url = `/api/v1/perps/account?${new URLSearchParams({ wallet: walletAddress }).toString()}`;
    fetch(url, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (res) => (res.ok ? ((await res.json()) as PerpsAccountPayload) : null))
      .then((payload) => {
        if (controller.signal.aborted || payload === null) return;
        setPositions(payload.positions.filter((pos) => pos.symbol.toUpperCase() === perpSymbol));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [leverage, walletAddress, perpSymbol, refreshNonce]);

  return positions;
}
