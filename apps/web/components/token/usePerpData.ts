"use client";

import type { Wallet } from "@upb/core/model/amount";
import { useCallback, useEffect, useRef, useState } from "react";
import { clampLeverage, LEVERAGE_MIN } from "./LeverageControl";
import type { PerpExecState } from "./perp-exec";
import type { PerpOrderType, PerpTimeInForce } from "./perp-tpsl-math";
import type {
  PerpsAccountPayload,
  PerpsGuardrailsView,
  PerpsMarketItem,
  PerpsPositionItem,
  PerpsPreviewItem,
  PerpsVenueId,
} from "./provider-groups";
import { fetchPerpsMarketsCached, parsePositiveDecimal, perpSymbolFor } from "./provider-groups";

export interface PerpTradeState {
  readonly perpSymbol: string;
  readonly hasPerps: boolean;
  readonly markets: readonly PerpsMarketItem[];
  readonly maxLeverage: number;
  readonly leverage: number;
  readonly setLeverage: (next: number) => void;
  readonly collateralUsd: string;
  readonly setCollateralUsd: (next: string) => void;
  readonly orderType: PerpOrderType;
  readonly setOrderType: (next: PerpOrderType) => void;
  readonly limitPriceUsd: string;
  readonly setLimitPriceUsd: (next: string) => void;
  readonly tif: PerpTimeInForce;
  readonly setTif: (next: PerpTimeInForce) => void;
  readonly takeProfitPriceUsd: string;
  readonly setTakeProfitPriceUsd: (next: string) => void;
  readonly stopLossPriceUsd: string;
  readonly setStopLossPriceUsd: (next: string) => void;
  readonly selectedVenue: PerpsVenueId | null;
  readonly setSelectedVenue: (venue: PerpsVenueId) => void;
  readonly previews: readonly PerpsPreviewItem[];
  readonly refusals: readonly { readonly venue: PerpsVenueId; readonly reason: string }[];
  readonly guardrails: PerpsGuardrailsView | null;
  readonly loading: boolean;
  readonly live: boolean;
  readonly error: string | null;
  readonly positions: readonly PerpsPositionItem[];
  readonly venueCollateral?: Readonly<Partial<Record<PerpsVenueId, string>>>;
  readonly execState: PerpExecState;
  readonly refreshPreview: () => void;
  readonly submitOrder: () => void;
  readonly fundAndOpenOrder?: (shortfallUsd: string) => void;
  readonly depositMargin: (venue: PerpsVenueId) => void;
  readonly withdrawMargin: (venue: PerpsVenueId) => void;
  readonly closePosition: (pos: PerpsPositionItem) => void;
  readonly dismissExec: () => void;
}

/** Triggers an immediate + delayed (3.5s) positions refresh nonce with automatic cleanup. */
export function useRefreshNonce(): readonly [number, () => void] {
  const [nonce, setNonce] = useState(0);
  const timerRef = useRef<number | null>(null);
  const schedule = useCallback(() => {
    setNonce((n) => n + 1);
    if (typeof window === "undefined") return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setNonce((n) => n + 1), 3_500);
  }, []);
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );
  return [nonce, schedule] as const;
}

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

/** Fetches live open perp positions & per-venue collateral for the connected wallet. */
export function usePerpPositions(
  perpSymbol: string,
  leverage: number,
  walletAddress: Wallet | null,
  refreshNonce: number,
): {
  readonly positions: readonly PerpsPositionItem[];
  readonly venueCollateral: Readonly<Partial<Record<PerpsVenueId, string>>>;
} {
  const [positions, setPositions] = useState<readonly PerpsPositionItem[]>([]);
  const [venueCollateral, setVenueCollateral] = useState<
    Readonly<Partial<Record<PerpsVenueId, string>>>
  >({});

  useEffect(() => {
    if (refreshNonce < 0 || leverage <= LEVERAGE_MIN || walletAddress === null) {
      setPositions([]);
      setVenueCollateral({});
      return;
    }
    const controller = new AbortController();
    const url = `/api/v1/perps/account?${new URLSearchParams({ wallet: walletAddress }).toString()}`;
    fetch(url, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (res) => (res.ok ? ((await res.json()) as PerpsAccountPayload) : null))
      .then((payload) => {
        if (controller.signal.aborted || payload === null) return;
        setPositions(payload.positions.filter((pos) => pos.symbol.toUpperCase() === perpSymbol));
        const next: Partial<Record<PerpsVenueId, string>> = {};
        for (const v of payload.venues ?? []) {
          if (v.ok && typeof v.collateralUsd === "string") next[v.venue] = v.collateralUsd;
        }
        setVenueCollateral(next);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [leverage, walletAddress, perpSymbol, refreshNonce]);

  return { positions, venueCollateral };
}
