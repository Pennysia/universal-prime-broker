"use client";

/**
 * Perpetual order panel rendered inside the unified BuyBox when `leverage > 1x`:
 * USDC margin input, quick presets, live cross-venue preview, non-custodial order execution
 * (`Long`/`Short`, `Deposit USDC` for Pacifica/Phoenix, and `Close` on open positions).
 */

import type { ExecutionMode } from "@upb/core/contract/order";
import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import type { PerpsCexEdge } from "../markets/types";
import styles from "./BuyBox.module.css";
import { PerpExecBanner, PerpPositionsList } from "./PerpExecStatus";
import { PerpMarginWell } from "./PerpMarginWell";
import { PerpOrderControls } from "./PerpOrderControls";
import { PerpPreviewDetails } from "./PerpPreviewDetails";
import type { PerpExecState } from "./perp-exec";
import {
  computeClientTpsl,
  type PerpOrderType,
  type PerpTimeInForce,
  venueSupportsOrderMode,
} from "./perp-tpsl-math";
import {
  canExecutePerpsAction,
  type PerpsGuardrailsView,
  type PerpsPositionItem,
  type PerpsPreviewItem,
  type PerpsVenueId,
  venueDisplayName,
} from "./provider-groups";

export interface PerpTradeBoxProps {
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly leverage: number;
  readonly collateralUsd: string;
  readonly hideMarginCard?: boolean;
  readonly previews: readonly (PerpsPreviewItem & { readonly cexEdge?: PerpsCexEdge | null })[];
  readonly selectedVenue: PerpsVenueId | null;
  readonly guardrails: PerpsGuardrailsView | null;
  readonly cexEdge?: PerpsCexEdge | null;
  readonly nowMs?: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly positions: readonly PerpsPositionItem[];
  readonly connected: boolean;
  readonly execState: PerpExecState;
  readonly executionMode?: ExecutionMode | undefined;
  readonly onExecutionModeChange?: ((mode: ExecutionMode) => void) | undefined;
  readonly orderType?: PerpOrderType;
  readonly limitPriceUsd?: string;
  readonly tif?: PerpTimeInForce;
  readonly takeProfitPriceUsd?: string;
  readonly stopLossPriceUsd?: string;
  readonly onOrderTypeChange?: (next: PerpOrderType) => void;
  readonly onLimitPriceChange?: (next: string) => void;
  readonly onTifChange?: (next: PerpTimeInForce) => void;
  readonly onTakeProfitChange?: (next: string) => void;
  readonly onStopLossChange?: (next: string) => void;
  readonly onCollateralChange: (next: string) => void;
  readonly onSelectVenue: (venue: PerpsVenueId) => void;
  readonly onConnect: () => void;
  readonly onSubmitOrder: () => void;
  readonly onDeposit: (venue: PerpsVenueId) => void;
  readonly onWithdraw?: (venue: PerpsVenueId) => void;
  readonly onClosePosition: (pos: PerpsPositionItem) => void;
  readonly onDismissExec: () => void;
}

export function PerpTradeBox({
  symbol,
  side,
  leverage,
  collateralUsd,
  hideMarginCard = false,
  previews,
  selectedVenue,
  guardrails,
  cexEdge,
  nowMs,
  loading,
  error,
  positions,
  connected,
  execState,
  executionMode = "standard",
  onExecutionModeChange,
  orderType = "market",
  limitPriceUsd = "",
  tif = "GTC",
  takeProfitPriceUsd = "",
  stopLossPriceUsd = "",
  onOrderTypeChange,
  onLimitPriceChange,
  onTifChange,
  onTakeProfitChange,
  onStopLossChange,
  onCollateralChange,
  onSelectVenue,
  onConnect,
  onSubmitOrder,
  onDeposit,
  onWithdraw,
  onClosePosition,
  onDismissExec,
}: PerpTradeBoxProps) {
  const active = previews.find((item) => item.venue === selectedVenue) ?? previews[0] ?? null;
  const hasTpsl = takeProfitPriceUsd.trim() !== "" || stopLossPriceUsd.trim() !== "";
  const tpslSummary = computeClientTpsl({
    side,
    orderType,
    entryPriceUsd: active?.entryPriceUsd ?? null,
    estLiquidationPriceUsd: active?.estLiquidationPriceUsd ?? null,
    sizeUsd: active?.sizeUsd ?? null,
    limitPriceUsd,
    takeProfitPriceUsd,
    stopLossPriceUsd,
  });
  const venueSupportsMode = (item: PerpsPreviewItem) =>
    canExecutePerpsAction(item.venue, "open", item) &&
    venueSupportsOrderMode(item.venue, orderType, hasTpsl);
  const bestExec = previews.find(venueSupportsMode) ?? null;
  const sideLabel = side === "buy" ? "Long" : "Short";
  const busy =
    execState.phase === "building" ||
    execState.phase === "signing" ||
    execState.phase === "submitting";
  const perpsPaused = guardrails !== null && !guardrails.perpsEnabled;
  const canOpenVenue = active !== null && venueSupportsMode(active);
  const canDeposit =
    connected && !busy && active !== null && canExecutePerpsAction(active.venue, "deposit", active);
  const canWithdraw =
    connected &&
    !busy &&
    onWithdraw !== undefined &&
    active !== null &&
    canExecutePerpsAction(active.venue, "withdraw", active);
  const canSubmit =
    connected && !busy && !loading && canOpenVenue && !perpsPaused && tpslSummary.error === null;
  const canSwitchToExec = !busy && active !== null && !canOpenVenue && bestExec !== null;

  const modeVerb = orderType === "limit" ? `Limit ${sideLabel}` : sideLabel;
  const ctaLabel = !connected
    ? "Sign in to trade"
    : busy
      ? execState.label
      : perpsPaused
        ? "Perps execution paused"
        : active !== null
          ? canOpenVenue
            ? `${modeVerb} ${symbol} ${leverage}x via ${venueDisplayName(active.venue)}`
            : bestExec !== null
              ? `Switch to ${venueDisplayName(bestExec.venue)} for ${hasTpsl ? "TP/SL" : orderType === "limit" ? "Limit" : "trade"}`
              : `${venueDisplayName(active.venue)} does not support this mode`
          : loading
            ? "Quoting live perp venues…"
            : `Enter margin to ${sideLabel.toLowerCase()} ${symbol}`;

  return (
    <div className={styles["perpStack"]}>
      {!hideMarginCard && onOrderTypeChange !== undefined ? (
        <PerpOrderControls
          side={side}
          busy={busy}
          refPriceUsd={active?.entryPriceUsd ?? null}
          orderType={orderType}
          limitPriceUsd={limitPriceUsd}
          tif={tif}
          takeProfitPriceUsd={takeProfitPriceUsd}
          stopLossPriceUsd={stopLossPriceUsd}
          tpslSummary={tpslSummary}
          onOrderTypeChange={onOrderTypeChange}
          onLimitPriceChange={onLimitPriceChange ?? (() => {})}
          onTifChange={onTifChange ?? (() => {})}
          onTakeProfitChange={onTakeProfitChange ?? (() => {})}
          onStopLossChange={onStopLossChange ?? (() => {})}
        />
      ) : null}

      {!hideMarginCard ? (
        <PerpMarginWell
          collateralUsd={collateralUsd}
          sizeUsd={active?.sizeUsd ?? null}
          leverage={leverage}
          busy={busy}
          onCollateralChange={onCollateralChange}
        />
      ) : null}

      {previews.length > 1 ? (
        <fieldset className={styles["venueBar"]}>
          <legend className={styles["srOnly"]}>Select perp venue</legend>
          {previews.map((item) => (
            <button
              key={item.venue}
              type="button"
              disabled={busy}
              className={cx(
                styles["venueChip"],
                active?.venue === item.venue && styles["venueChipOn"],
              )}
              aria-pressed={active?.venue === item.venue}
              onClick={() => onSelectVenue(item.venue)}
            >
              {venueDisplayName(item.venue)}
            </button>
          ))}
        </fieldset>
      ) : null}

      {error !== null ? (
        <p className={styles["perpError"]} role="alert">
          {error}
        </p>
      ) : active !== null ? (
        <PerpPreviewDetails
          symbol={symbol}
          active={active}
          cexEdge={cexEdge}
          nowMs={nowMs}
          busy={busy}
          executionMode={executionMode}
          onExecutionModeChange={onExecutionModeChange}
        />
      ) : (
        <p className={styles["perpNote"]} role="status">
          {loading
            ? "Quoting live perp venues…"
            : `Enter USDC margin to preview ${sideLabel} ${symbol}.`}
        </p>
      )}

      <div className={styles["perpActions"]}>
        <button
          type="button"
          className={styles["perpCta"]}
          disabled={connected ? !(canSubmit || canSwitchToExec) : false}
          onClick={
            !connected
              ? onConnect
              : canSwitchToExec && bestExec !== null
                ? () => onSelectVenue(bestExec.venue)
                : onSubmitOrder
          }
        >
          {ctaLabel}
        </button>

        {canDeposit || canWithdraw ? (
          <div className={styles["perpActions"]}>
            {canDeposit ? (
              <button
                type="button"
                className={styles["perpSecondary"]}
                onClick={() => onDeposit(active.venue)}
              >
                Deposit {collateralUsd || "0"} USDC to {venueDisplayName(active.venue)}
              </button>
            ) : null}
            {canWithdraw ? (
              <button
                type="button"
                className={styles["perpSecondary"]}
                onClick={() => onWithdraw(active.venue)}
              >
                Withdraw {collateralUsd || "0"} USDC from {venueDisplayName(active.venue)}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <PerpExecBanner execState={execState} onDismiss={onDismissExec} />

      {guardrails !== null ? (
        <p className={styles["perpGuard"]}>
          {guardrails.maxLeverage !== null
            ? `Max ${guardrails.maxLeverage}x`
            : "Venue-native leverage"}{" "}
          · Max notional ${guardrails.maxNotionalUsd.toLocaleString("en-US")} ·{" "}
          <Link href="/perps" className={styles["profileLink"]}>
            Perps terminal ↗
          </Link>
        </p>
      ) : null}

      <PerpPositionsList
        symbol={symbol}
        positions={positions}
        busy={busy}
        connected={connected}
        onClosePosition={onClosePosition}
      />
    </div>
  );
}
