"use client";

/**
 * Perp market detection, `?leverage=N` hydration, live `POST /api/v1/perps/preview` comparison,
 * connected wallet open positions, and non-custodial Perps execution (`open` / `close` / `deposit`).
 */

import type { Wallet } from "@upb/core/model/amount";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WalletSigner } from "../../lib/wallet/signing";
import { clampLeverage, LEVERAGE_MIN } from "./LeverageControl";
import { executePerpAction, fetchPerpsPreview, type PerpExecState } from "./perp-exec";
import {
  canExecutePerpsAction,
  fetchPerpsMarketsCached,
  type PerpsAccountPayload,
  type PerpsGuardrailsView,
  type PerpsMarketItem,
  type PerpsPositionItem,
  type PerpsPreviewItem,
  type PerpsSide,
  type PerpsVenueId,
  parsePositiveDecimal,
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
  readonly execState: PerpExecState;
  readonly refreshPreview: () => void;
  readonly submitOrder: () => void;
  readonly depositMargin: (venue: PerpsVenueId) => void;
  readonly withdrawMargin: (venue: PerpsVenueId) => void;
  readonly closePosition: (pos: PerpsPositionItem) => void;
  readonly dismissExec: () => void;
}

const VALID_DECIMAL = /^\d{1,8}(\.\d{1,4})?$/;

export function usePerpTrade(
  tokenSymbol: string,
  side: "buy" | "sell",
  walletAddress: Wallet | null,
  signer: WalletSigner | null = null,
): PerpTradeState {
  const perpSymbol = perpSymbolFor(tokenSymbol);
  const perpSide: PerpsSide = side === "buy" ? "long" : "short";

  const [markets, setMarkets] = useState<readonly PerpsMarketItem[]>([]);
  const [maxLeverage, setMaxLeverage] = useState(LEVERAGE_MIN);
  const [leverage, setLeverageState] = useState(LEVERAGE_MIN);
  const [collateralUsd, setCollateralUsd] = useState("100");
  const [selectedVenue, setSelectedVenue] = useState<PerpsVenueId | null>(null);
  const [previews, setPreviews] = useState<readonly PerpsPreviewItem[]>([]);
  const [refusals, setRefusals] = useState<readonly { venue: PerpsVenueId; reason: string }[]>([]);
  const [guardrails, setGuardrails] = useState<PerpsGuardrailsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [positions, setPositions] = useState<readonly PerpsPositionItem[]>([]);
  const [execState, setExecState] = useState<PerpExecState>({ phase: "idle" });
  const [nonce, setNonce] = useState(0);
  const [positionsNonce, setPositionsNonce] = useState(0);
  const delayedRefreshRef = useRef<number | null>(null);

  const schedulePositionsRefresh = useCallback(() => {
    setPositionsNonce((n) => n + 1);
    if (typeof window === "undefined") return;
    if (delayedRefreshRef.current !== null) window.clearTimeout(delayedRefreshRef.current);
    delayedRefreshRef.current = window.setTimeout(() => setPositionsNonce((n) => n + 1), 3_500);
  }, []);

  useEffect(() => {
    return () => {
      if (delayedRefreshRef.current !== null) window.clearTimeout(delayedRefreshRef.current);
    };
  }, []);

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
          setLeverageState(clampLeverage(parsed, top));
        }
      }
    });
    return () => {
      active = false;
    };
  }, [perpSymbol]);

  const effectiveMaxLeverage =
    guardrails?.maxLeverage != null
      ? Math.max(LEVERAGE_MIN, Math.min(maxLeverage, guardrails.maxLeverage))
      : maxLeverage;
  const setLeverage = useCallback(
    (next: number) => setLeverageState(clampLeverage(next, effectiveMaxLeverage)),
    [effectiveMaxLeverage],
  );

  useEffect(() => {
    const clean = collateralUsd.trim();
    if (
      nonce < 0 ||
      leverage <= LEVERAGE_MIN ||
      !VALID_DECIMAL.test(clean) ||
      /^0+(\.0+)?$/.test(clean)
    ) {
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
      fetchPerpsPreview(
        { symbol: perpSymbol, side: perpSide, collateralUsd: clean, leverage },
        controller.signal,
      )
        .then((payload) => {
          if (controller.signal.aborted) return;
          setPreviews(payload.previews);
          setRefusals(payload.refusals);
          setGuardrails(payload.guardrails);
          if (payload.guardrails.maxLeverage != null && leverage > payload.guardrails.maxLeverage) {
            setLeverageState(clampLeverage(leverage, payload.guardrails.maxLeverage));
          }
          const bestExec = payload.previews.find((p) => canExecutePerpsAction(p.venue, "open", p));
          setSelectedVenue((prev) =>
            prev && payload.previews.some((p) => p.venue === prev)
              ? prev
              : (bestExec?.venue ?? payload.previews[0]?.venue ?? null),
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
    if (positionsNonce < 0 || leverage <= LEVERAGE_MIN || walletAddress === null) {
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
  }, [leverage, walletAddress, perpSymbol, positionsNonce]);

  const busy =
    execState.phase === "building" ||
    execState.phase === "signing" ||
    execState.phase === "submitting";

  const submitOrder = useCallback(() => {
    const active = previews.find((p) => p.venue === selectedVenue) ?? previews[0] ?? null;
    const clean = collateralUsd.trim();
    if (busy || signer === null || active === null || !VALID_DECIMAL.test(clean)) return;
    if (!canExecutePerpsAction(active.venue, "open", active)) return;
    void executePerpAction(
      {
        venue: active.venue,
        action: "open",
        symbol: perpSymbol,
        side: perpSide,
        collateralUsd: clean,
        leverage,
        wallet: signer.address,
      },
      signer,
      setExecState,
    ).then((res) => {
      if (res !== null) schedulePositionsRefresh();
    });
  }, [
    busy,
    signer,
    previews,
    selectedVenue,
    collateralUsd,
    perpSymbol,
    perpSide,
    leverage,
    schedulePositionsRefresh,
  ]);

  const runMarginAction = useCallback(
    (venue: PerpsVenueId, action: "deposit" | "withdraw") => {
      if (busy || signer === null || !canExecutePerpsAction(venue, action)) return;
      const clean = collateralUsd.trim();
      if (!VALID_DECIMAL.test(clean) || /^0+(\.0+)?$/.test(clean)) return;
      void executePerpAction(
        { venue, action, symbol: perpSymbol, collateralUsd: clean, wallet: signer.address },
        signer,
        setExecState,
      ).then((res) => {
        if (res !== null) schedulePositionsRefresh();
      });
    },
    [busy, signer, collateralUsd, perpSymbol, schedulePositionsRefresh],
  );
  const depositMargin = useCallback(
    (v: PerpsVenueId) => runMarginAction(v, "deposit"),
    [runMarginAction],
  );
  const withdrawMargin = useCallback(
    (v: PerpsVenueId) => runMarginAction(v, "withdraw"),
    [runMarginAction],
  );

  const closePosition = useCallback(
    (pos: PerpsPositionItem) => {
      if (busy || signer === null) return;
      void executePerpAction(
        {
          venue: pos.venue,
          action: "close",
          symbol: pos.symbol,
          side: pos.side,
          sizeBase: pos.sizeBase,
          isolated: pos.isolated,
          wallet: signer.address,
        },
        signer,
        setExecState,
      ).then((res) => {
        if (res !== null) schedulePositionsRefresh();
      });
    },
    [busy, signer, schedulePositionsRefresh],
  );

  return {
    perpSymbol,
    markets,
    maxLeverage: effectiveMaxLeverage,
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
    execState,
    refreshPreview: () => setNonce((n) => n + 1),
    submitOrder,
    depositMargin,
    withdrawMargin,
    closePosition,
    dismissExec: () => setExecState({ phase: "idle" }),
  };
}
