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
} from "./provider-groups";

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
): { readonly markets: readonly PerpsMarketItem[]; readonly maxLeverage: number } {
  const [markets, setMarkets] = useState<readonly PerpsMarketItem[]>([]);
  const [maxLeverage, setMaxLeverage] = useState(LEVERAGE_MIN);

  useEffect(() => {
    let active = true;
    void fetchPerpsMarketsCached().then((payload) => {
      if (!active || payload === null) return;
      const list = payload.marketsBySymbol[perpSymbol] ?? [];
      setMarkets(list);
      const top = list.reduce((acc, m) => Math.max(m.maxLeverage, acc), LEVERAGE_MIN);
      setMaxLeverage(top);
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

  return { markets, maxLeverage };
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
