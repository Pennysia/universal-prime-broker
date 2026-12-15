"use client";

/**
 * Perpetual order panel rendered inside the unified BuyBox when `leverage > 1x`:
 * USDC margin input, quick presets, live cross-venue preview, non-custodial order execution
 * (`Long`/`Short`, `Deposit USDC` for Pacifica/Phoenix, and `Close` on open positions).
 */

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import type { PerpsCexEdge } from "../markets/types";
import styles from "./BuyBox.module.css";
import { PerpExecBanner, PerpPositionsList } from "./PerpExecStatus";
import { PerpTradeBoxCexPill } from "./PerpTradeBoxCexPill";
import type { PerpExecState } from "./perp-exec";
import {
  canExecutePerpsAction,
  formatDecimalUsd,
  type PerpsGuardrailsView,
  type PerpsPositionItem,
  type PerpsPreviewItem,
  type PerpsVenueId,
  venueDisplayName,
} from "./provider-groups";

const MARGIN_PRESETS = ["25", "100", "500", "1000"] as const;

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
  readonly onCollateralChange: (next: string) => void;
  readonly onSelectVenue: (venue: PerpsVenueId) => void;
  readonly onConnect: () => void;
  readonly onSubmitOrder: () => void;
  readonly onDeposit: (venue: PerpsVenueId) => void;
  readonly onWithdraw?: (venue: PerpsVenueId) => void;
  readonly onClosePosition: (pos: PerpsPositionItem) => void;
  readonly onDismissExec: () => void;
}

function formatFunding(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return "—";
  return `${bps > 0 ? "+" : ""}${bps.toFixed(2)} bps/hr`;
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
  const bestExec = previews.find((item) => canExecutePerpsAction(item.venue, "open", item)) ?? null;
  const sideLabel = side === "buy" ? "Long" : "Short";
  const busy =
    execState.phase === "building" ||
    execState.phase === "signing" ||
    execState.phase === "submitting";
  const perpsPaused = guardrails !== null && !guardrails.perpsEnabled;
  const canOpenVenue = active !== null && canExecutePerpsAction(active.venue, "open", active);
  const canDeposit =
    connected && !busy && active !== null && canExecutePerpsAction(active.venue, "deposit", active);
  const canWithdraw =
    connected &&
    !busy &&
    onWithdraw !== undefined &&
    active !== null &&
    canExecutePerpsAction(active.venue, "withdraw", active);
  const canSubmit = connected && !busy && !loading && canOpenVenue && !perpsPaused;
  const canSwitchToExec = !busy && active !== null && !canOpenVenue && bestExec !== null;

  const ctaLabel = !connected
    ? "Sign in to trade"
    : busy
      ? execState.label
      : perpsPaused
        ? "Perps execution paused"
        : active !== null
          ? canOpenVenue
            ? `${sideLabel} ${symbol} ${leverage}x via ${venueDisplayName(active.venue)}`
            : bestExec !== null
              ? `Switch to ${venueDisplayName(bestExec.venue)} to trade`
              : `${venueDisplayName(active.venue)} is quote-only`
          : loading
            ? "Quoting live perp venues…"
            : `Enter margin to ${sideLabel.toLowerCase()} ${symbol}`;

  return (
    <div className={styles["perpStack"]}>
      {!hideMarginCard ? (
        <div className={styles["amount"]}>
          <div className={styles["amountTop"]}>
            <span>Margin (USDC)</span>
            <span>
              {active !== null
                ? `Size ${formatDecimalUsd(active.sizeUsd)}`
                : `${leverage}x notional`}
            </span>
          </div>
          <div className={styles["amountMain"]}>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-label="USDC margin collateral"
              className={styles["perpInput"]}
              placeholder="100"
              disabled={busy}
              value={collateralUsd}
              onChange={(e) => {
                const next = e.target.value.replace(/[^0-9.]/g, "").slice(0, 12);
                if (next === "" || /^\d*\.?\d*$/.test(next)) onCollateralChange(next);
              }}
            />
            <span className={styles["staticToken"]}>USDC</span>
          </div>
          <fieldset className={styles["presetRow"]}>
            <legend className={styles["srOnly"]}>Margin presets</legend>
            {MARGIN_PRESETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={busy}
                className={cx(
                  styles["presetChip"],
                  collateralUsd === amt && styles["presetChipOn"],
                )}
                onClick={() => onCollateralChange(amt)}
              >
                ${amt === "1000" ? "1,000" : amt}
              </button>
            ))}
          </fieldset>
        </div>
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
        <>
          <PerpTradeBoxCexPill
            symbol={symbol}
            entryPriceUsd={active.entryPriceUsd}
            fundingHourlyBps={active.fundingHourlyBps}
            serverEdge={cexEdge !== undefined ? cexEdge : active.cexEdge}
            {...(nowMs === undefined ? {} : { nowMs })}
          />
          <dl className={styles["kv"]}>
            <dt>Venue</dt>
            <dd className={styles["kvProvider"]}>
              <span className={styles["providerName"]}>{venueDisplayName(active.venue)}</span>
              {active.savingsBpsVsNext != null && active.savingsBpsVsNext > 0 ? (
                <span className={styles["perpEdge"]}>
                  saves {active.savingsBpsVsNext.toFixed(1)} bps
                </span>
              ) : null}
            </dd>
            <dt>Entry price</dt>
            <dd>{formatDecimalUsd(active.entryPriceUsd)}</dd>
            <dt>Est. fee</dt>
            <dd>{formatDecimalUsd(active.estimatedFeeUsd)}</dd>
            <dt>Funding / hr</dt>
            <dd>{formatFunding(active.fundingHourlyBps)}</dd>
            <dt>24h carry</dt>
            <dd>{formatDecimalUsd(active.carry24hUsd)}</dd>
            <dt>Est. liquidation</dt>
            <dd>{formatDecimalUsd(active.estLiquidationPriceUsd)}</dd>
          </dl>
        </>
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
