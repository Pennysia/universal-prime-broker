"use client";

/**
 * Perp market detection, `?leverage=N` query param hydration, live `POST /api/v1/perps/preview`
 * comparison, and connected wallet open positions (`GET /api/v1/perps/account?wallet=...`)
 * for the unified Spot/Perp trade box on `/t/[symbol]`.
 */

import type { Wallet } from "@upb/core/model/amount";
import { useCallback, useEffect, useState } from "react";
import { clampLeverage, LEVERAGE_MIN } from "./LeverageControl";
import {
  fetchPerpsMarketsCached,
  type PerpsAccountPayload,
  type PerpsGuardrailsView,
  type PerpsMarketItem,
  type PerpsPositionItem,
  type PerpsPreviewItem,
  type PerpsPreviewResponse,
  type PerpsSide,
  type PerpsVenueId,
  parsePositiveInt,
  perpSymbolFor,
} from "./provider-groups";

export interface PerpTradeState {
  readonly perpSymbol: string;
  readonly markets: readonly PerpsMarketItem[];
  readonly maxLeverage: number;
  readonly leverage: number;
  readonly setLeverage: (next: number) => void;
  readonly collateralUsd: string;
  readonly setCollateralUsd: (next: string) => void;
  readonly selectedVenue: PerpsVenueId | null;
  readonly setSelectedVenue: (venue: PerpsVenueId) => void;
  readonly previews: readonly PerpsPreviewItem[];
  readonly refusals: readonly { readonly venue: PerpsVenueId; readonly reason: string }[];
  readonly guardrails: PerpsGuardrailsView | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly positions: readonly PerpsPositionItem[];
  readonly refreshPreview: () => void;
}

const VALID_DECIMAL = /^\d{1,8}(\.\d{1,4})?$/;

export function usePerpTrade(
  tokenSymbol: string,
  side: "buy" | "sell",
  walletAddress: Wallet | null,
): PerpTradeState {
  const perpSymbol = perpSymbolFor(tokenSymbol);
  const perpSide: PerpsSide = side === "buy" ? "long" : "short";

  const [markets, setMarkets] = useState<readonly PerpsMarketItem[]>([]);
  const [maxLeverage, setMaxLeverage] = useState<number>(LEVERAGE_MIN);
  const [leverage, setLeverageState] = useState<number>(LEVERAGE_MIN);
  const [collateralUsd, setCollateralUsd] = useState<string>("100");
  const [selectedVenue, setSelectedVenue] = useState<PerpsVenueId | null>(null);
  const [previews, setPreviews] = useState<readonly PerpsPreviewItem[]>([]);
  const [refusals, setRefusals] = useState<
    readonly { readonly venue: PerpsVenueId; readonly reason: string }[]
  >([]);
  const [guardrails, setGuardrails] = useState<PerpsGuardrailsView | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [positions, setPositions] = useState<readonly PerpsPositionItem[]>([]);
  const [nonce, setNonce] = useState<number>(0);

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
        const parsed = rawLev ? parsePositiveInt(rawLev) : null;
        if (parsed !== null && parsed > LEVERAGE_MIN) {
          setLeverageState(clampLeverage(parsed, top));
        }
      }
    });
    return () => {
      active = false;
    };
  }, [perpSymbol]);

  const setLeverage = useCallback(
    (next: number) => {
      setLeverageState(clampLeverage(next, maxLeverage));
    },
    [maxLeverage],
  );

  useEffect(() => {
    if (nonce < 0 || leverage <= LEVERAGE_MIN) {
      setPreviews([]);
      setRefusals([]);
      setError(null);
      setLoading(false);
      return;
    }
    const clean = collateralUsd.trim();
    if (!VALID_DECIMAL.test(clean) || /^0+(\.0+)?$/.test(clean)) {
      setPreviews([]);
      setRefusals([]);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      fetch("/api/v1/perps/preview", {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          symbol: perpSymbol,
          side: perpSide,
          collateralUsd: clean,
          leverage,
        }),
      })
        .then(async (res) => {
          const body = (await res.json().catch(() => null)) as
            | PerpsPreviewResponse
            | { error?: { reason?: string; message?: string } }
            | null;
          if (!res.ok) {
            const msg =
              body && "error" in body
                ? (body.error?.reason ?? body.error?.message ?? `HTTP ${res.status}`)
                : `HTTP ${res.status}`;
            throw new Error(msg);
          }
          return body as PerpsPreviewResponse;
        })
        .then((payload) => {
          if (controller.signal.aborted) return;
          setPreviews(payload.previews);
          setRefusals(payload.refusals);
          setGuardrails(payload.guardrails);
          setSelectedVenue((prev) =>
            prev && payload.previews.some((p) => p.venue === prev)
              ? prev
              : (payload.previews[0]?.venue ?? null),
          );
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : "Perp preview failed");
          setPreviews([]);
          setLoading(false);
        });
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [leverage, collateralUsd, perpSymbol, perpSide, nonce]);

  useEffect(() => {
    if (leverage <= LEVERAGE_MIN || walletAddress === null) {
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
  }, [leverage, walletAddress, perpSymbol]);

  return {
    perpSymbol,
    markets,
    maxLeverage,
    leverage,
    setLeverage,
    collateralUsd,
    setCollateralUsd,
    selectedVenue,
    setSelectedVenue,
    previews,
    refusals,
    guardrails,
    loading,
    error,
    positions,
    refreshPreview: () => setNonce((n) => n + 1),
  };
}
