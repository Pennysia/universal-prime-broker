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
import { resolvePerpActionModel } from "./perp-funding-flow";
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
  readonly venueCollateral?: Readonly<Partial<Record<PerpsVenueId, string>>> | undefined;
  readonly walletUsdcRaw?: bigint | null | undefined;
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
  readonly onFundAndOpen?: ((shortfallUsd: string) => void) | undefined;
  readonly onDeposit: (venue: PerpsVenueId) => void;
  readonly onWithdraw?: (venue: PerpsVenueId) => void;
  readonly onClosePosition: (pos: PerpsPositionItem) => void;
  readonly onDismissExec: () => void;
}

export function PerpTradeBox(props: PerpTradeBoxProps) {
  const {
    symbol,
    side,
    leverage,
    collateralUsd,
    previews,
    guardrails,
    loading,
    connected,
    execState,
  } = props;
  const hideMarginCard = props.hideMarginCard ?? false;
  const executionMode = props.executionMode ?? "standard";
  const orderType = props.orderType ?? "market";
  const limitPriceUsd = props.limitPriceUsd ?? "";
  const tif = props.tif ?? "GTC";
  const takeProfitPriceUsd = props.takeProfitPriceUsd ?? "";
  const stopLossPriceUsd = props.stopLossPriceUsd ?? "";
  const active = previews.find((item) => item.venue === props.selectedVenue) ?? previews[0] ?? null;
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
    props.onWithdraw !== undefined &&
    active !== null &&
    canExecutePerpsAction(active.venue, "withdraw", active);
  const { fundingPlan, fundingNotice, fundShortfallUsd, ctaLabel } = resolvePerpActionModel({
    connected,
    busy,
    busyLabel: busy ? execState.label : "",
    perpsPaused,
    loading,
    sideLabel,
    orderType,
    hasTpsl,
    symbol,
    leverage,
    collateralUsd,
    activeVenue: active?.venue ?? null,
    activeVenueName: active !== null ? venueDisplayName(active.venue) : null,
    canOpenVenue,
    bestExecVenueName: bestExec !== null ? venueDisplayName(bestExec.venue) : null,
    venueCollateralUsd: active !== null ? (props.venueCollateral?.[active.venue] ?? null) : null,
    walletUsdcRaw: props.walletUsdcRaw ?? null,
    hasFundAndOpen: props.onFundAndOpen !== undefined,
  });
  const canSubmit =
    connected &&
    !busy &&
    !loading &&
    canOpenVenue &&
    !perpsPaused &&
    tpslSummary.error === null &&
    fundingPlan.kind !== "insufficient_wallet";
  const canSwitchToExec = !busy && active !== null && !canOpenVenue && bestExec !== null;

  return (
    <div className={styles["perpStack"]}>
      {!hideMarginCard && props.onOrderTypeChange !== undefined ? (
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
          onOrderTypeChange={props.onOrderTypeChange}
          onLimitPriceChange={props.onLimitPriceChange ?? (() => {})}
          onTifChange={props.onTifChange ?? (() => {})}
          onTakeProfitChange={props.onTakeProfitChange ?? (() => {})}
          onStopLossChange={props.onStopLossChange ?? (() => {})}
        />
      ) : null}

      {!hideMarginCard ? (
        <PerpMarginWell
          collateralUsd={collateralUsd}
          sizeUsd={active?.sizeUsd ?? null}
          leverage={leverage}
          busy={busy}
          onCollateralChange={props.onCollateralChange}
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
              onClick={() => props.onSelectVenue(item.venue)}
            >
              {venueDisplayName(item.venue)}
            </button>
          ))}
        </fieldset>
      ) : null}

      {props.error !== null ? (
        <p className={styles["perpError"]} role="alert">
          {props.error}
        </p>
      ) : active !== null ? (
        <PerpPreviewDetails
          symbol={symbol}
          active={active}
          cexEdge={props.cexEdge}
          nowMs={props.nowMs}
          busy={busy}
          executionMode={executionMode}
          onExecutionModeChange={props.onExecutionModeChange}
        />
      ) : (
        <p className={styles["perpNote"]} role="status">
          {loading
            ? "Quoting live perp venues…"
            : `Enter USDC margin to preview ${sideLabel} ${symbol}.`}
        </p>
      )}

      <div className={styles["perpActions"]}>
        {fundingNotice !== null ? (
          <p className={styles["perpNote"]} role="status">
            {fundingNotice}
          </p>
        ) : null}
        <button
          type="button"
          className={styles["perpCta"]}
          disabled={connected ? !(canSubmit || canSwitchToExec) : false}
          onClick={
            !connected
              ? props.onConnect
              : canSwitchToExec && bestExec !== null
                ? () => props.onSelectVenue(bestExec.venue)
                : fundShortfallUsd !== null
                  ? () => props.onFundAndOpen?.(fundShortfallUsd)
                  : props.onSubmitOrder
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
                onClick={() => props.onDeposit(active.venue)}
              >
                Deposit {collateralUsd || "0"} USDC to {venueDisplayName(active.venue)}
              </button>
            ) : null}
            {canWithdraw ? (
              <button
                type="button"
                className={styles["perpSecondary"]}
                onClick={() => props.onWithdraw?.(active.venue)}
              >
                Withdraw {collateralUsd || "0"} USDC from {venueDisplayName(active.venue)}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <PerpExecBanner execState={execState} onDismiss={props.onDismissExec} />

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
        positions={props.positions}
        busy={busy}
        connected={connected}
        onClosePosition={props.onClosePosition}
      />
    </div>
  );
}
