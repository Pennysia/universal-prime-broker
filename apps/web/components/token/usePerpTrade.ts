"use client";

/**
 * Perp market detection, `?leverage=N` hydration, live `POST /api/v1/perps/preview` comparison,
 * connected wallet open positions, and non-custodial Perps execution (`open` / `close` / `deposit`).
 */

import type { ExecutionMode } from "@upb/core/contract/order";
import type { Wallet } from "@upb/core/model/amount";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WalletSigner } from "../../lib/wallet/signing";
import { clampLeverage, LEVERAGE_MIN } from "./LeverageControl";
import { executePerpAction, type PerpExecState } from "./perp-exec";
import {
  isPositiveDecimalInput,
  pickSelectedPerpVenue,
  subscribePerpsPreviewStream,
} from "./perp-preview-stream";
import type { PerpOrderType, PerpTimeInForce } from "./perp-tpsl-math";
import {
  canExecutePerpsAction,
  type PerpsGuardrailsView,
  type PerpsMarketItem,
  type PerpsPositionItem,
  type PerpsPreviewItem,
  type PerpsSide,
  type PerpsVenueId,
  perpSymbolFor,
} from "./provider-groups";
import { usePerpMarkets, usePerpOrderMode, usePerpPositions } from "./usePerpData";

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
  readonly execState: PerpExecState;
  readonly refreshPreview: () => void;
  readonly submitOrder: () => void;
  readonly depositMargin: (venue: PerpsVenueId) => void;
  readonly withdrawMargin: (venue: PerpsVenueId) => void;
  readonly closePosition: (pos: PerpsPositionItem) => void;
  readonly dismissExec: () => void;
}

export function usePerpTrade(
  tokenSymbol: string,
  side: "buy" | "sell",
  walletAddress: Wallet | null,
  signer: WalletSigner | null = null,
  executionMode: ExecutionMode = "standard",
): PerpTradeState {
  const perpSymbol = perpSymbolFor(tokenSymbol);
  const perpSide: PerpsSide = side === "buy" ? "long" : "short";

  const [leverage, setLeverageState] = useState(LEVERAGE_MIN);
  const [collateralUsd, setCollateralUsd] = useState("");
  const mode = usePerpOrderMode();
  const [selectedVenue, setSelectedVenue] = useState<PerpsVenueId | null>(null);
  const [previews, setPreviews] = useState<readonly PerpsPreviewItem[]>([]);
  const [refusals, setRefusals] = useState<readonly { venue: PerpsVenueId; reason: string }[]>([]);
  const [guardrails, setGuardrails] = useState<PerpsGuardrailsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
  useEffect(
    () => () => {
      if (delayedRefreshRef.current !== null) window.clearTimeout(delayedRefreshRef.current);
    },
    [],
  );

  const { markets, maxLeverage, hasPerps } = usePerpMarkets(perpSymbol, setLeverageState);
  const positions = usePerpPositions(perpSymbol, leverage, walletAddress, positionsNonce);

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
    if (nonce < 0 || leverage <= LEVERAGE_MIN || !isPositiveDecimalInput(clean)) {
      setPreviews([]);
      setRefusals([]);
      setError(null);
      setLoading(false);
      setLive(false);
      return;
    }

    let stopStream: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      stopStream = subscribePerpsPreviewStream(
        { symbol: perpSymbol, side: perpSide, collateralUsd: clean, leverage },
        {
          onLiveChange: setLive,
          onPreview(payload) {
            setPreviews(payload.previews);
            setRefusals(payload.refusals);
            setGuardrails(payload.guardrails);
            if (
              payload.guardrails.maxLeverage != null &&
              leverage > payload.guardrails.maxLeverage
            ) {
              setLeverageState(clampLeverage(leverage, payload.guardrails.maxLeverage));
            }
            setSelectedVenue((prev) => pickSelectedPerpVenue(prev, payload.previews));
            setError(null);
            setLoading(false);
          },
          onError(message) {
            setError(message);
            setPreviews([]);
            setLoading(false);
          },
        },
      );
    }, 200);

    return () => {
      window.clearTimeout(timer);
      stopStream?.();
      setLive(false);
    };
  }, [leverage, collateralUsd, perpSymbol, perpSide, nonce]);

  const busy =
    execState.phase === "building" ||
    execState.phase === "signing" ||
    execState.phase === "submitting";

  const submitOrder = useCallback(() => {
    const active = previews.find((p) => p.venue === selectedVenue) ?? previews[0] ?? null;
    const clean = collateralUsd.trim();
    if (busy || signer === null || active === null || !isPositiveDecimalInput(clean)) return;
    if (!canExecutePerpsAction(active.venue, "open", active)) return;
    const tp = mode.takeProfitPriceUsd.trim();
    const sl = mode.stopLossPriceUsd.trim();
    const lim = mode.limitPriceUsd.trim();
    void executePerpAction(
      {
        venue: active.venue,
        action: "open",
        symbol: perpSymbol,
        side: perpSide,
        orderType: mode.orderType,
        ...(mode.orderType === "limit" && lim !== "" ? { limitPriceUsd: lim, tif: mode.tif } : {}),
        ...(tp !== "" ? { takeProfitPriceUsd: tp } : {}),
        ...(sl !== "" ? { stopLossPriceUsd: sl } : {}),
        collateralUsd: clean,
        leverage,
        executionMode,
        wallet: signer.address,
      },
      signer,
      setExecState,
    ).then((res) => res !== null && schedulePositionsRefresh());
  }, [
    busy,
    signer,
    previews,
    selectedVenue,
    collateralUsd,
    perpSymbol,
    perpSide,
    mode.orderType,
    mode.limitPriceUsd,
    mode.tif,
    mode.takeProfitPriceUsd,
    mode.stopLossPriceUsd,
    leverage,
    executionMode,
    schedulePositionsRefresh,
  ]);

  const runMarginAction = useCallback(
    (venue: PerpsVenueId, action: "deposit" | "withdraw") => {
      const clean = collateralUsd.trim();
      if (
        busy ||
        signer === null ||
        !canExecutePerpsAction(venue, action) ||
        !isPositiveDecimalInput(clean)
      )
        return;
      void executePerpAction(
        {
          venue,
          action,
          symbol: perpSymbol,
          collateralUsd: clean,
          executionMode,
          wallet: signer.address,
        },
        signer,
        setExecState,
      ).then((res) => res !== null && schedulePositionsRefresh());
    },
    [busy, signer, collateralUsd, perpSymbol, executionMode, schedulePositionsRefresh],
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
          executionMode,
          wallet: signer.address,
        },
        signer,
        setExecState,
      ).then((res) => res !== null && schedulePositionsRefresh());
    },
    [busy, signer, executionMode, schedulePositionsRefresh],
  );

  return {
    perpSymbol,
    hasPerps,
    markets,
    maxLeverage: effectiveMaxLeverage,
    leverage,
    setLeverage,
    collateralUsd,
    setCollateralUsd,
    ...mode,
    selectedVenue,
    setSelectedVenue,
    previews,
    refusals,
    guardrails,
    loading,
    live,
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
