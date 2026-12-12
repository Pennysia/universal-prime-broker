"use client";

/**
 * Perpetual order panel rendered inside the unified BuyBox when `leverage > 1x`:
 * USDC margin input, quick presets, live cross-venue preview, non-custodial order execution
 * (`Long`/`Short`, `Deposit USDC` for Pacifica/Phoenix, and `Close` on open positions).
 */

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import { shortAddress, txUrl } from "../../lib/ui/links";
import { ExternalLink } from "../ui/ExternalLink";
import styles from "./BuyBox.module.css";
import type { PerpExecState } from "./perp-exec";
import {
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
  readonly previews: readonly PerpsPreviewItem[];
  readonly selectedVenue: PerpsVenueId | null;
  readonly guardrails: PerpsGuardrailsView | null;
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
  previews,
  selectedVenue,
  guardrails,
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
  onClosePosition,
  onDismissExec,
}: PerpTradeBoxProps) {
  const active = previews.find((item) => item.venue === selectedVenue) ?? previews[0] ?? null;
  const sideLabel = side === "buy" ? "Long" : "Short";
  const busy =
    execState.phase === "building" ||
    execState.phase === "signing" ||
    execState.phase === "submitting";
  const perpsPaused = guardrails !== null && !guardrails.perpsEnabled;
  const canDeposit =
    connected &&
    !busy &&
    active !== null &&
    (active.venue === "pacifica" || active.venue === "phoenix");
  const canSubmit = connected && !busy && !loading && active !== null && !perpsPaused;

  const ctaLabel = !connected
    ? "Sign in to trade"
    : busy
      ? execState.label
      : perpsPaused
        ? "Perps execution paused"
        : active !== null
          ? `${sideLabel} ${symbol} ${leverage}x via ${venueDisplayName(active.venue)}`
          : loading
            ? "Quoting live perp venues…"
            : `Enter margin to ${sideLabel.toLowerCase()} ${symbol}`;

  const doneTxHref =
    execState.phase === "done" && execState.signature !== null ? txUrl(execState.signature) : null;

  return (
    <div className={styles["perpStack"]}>
      <div className={styles["amount"]}>
        <div className={styles["amountTop"]}>
          <span>Margin (USDC)</span>
          <span>
            {active !== null ? `Size ${formatDecimalUsd(active.sizeUsd)}` : `${leverage}x notional`}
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
              className={cx(styles["presetChip"], collateralUsd === amt && styles["presetChipOn"])}
              onClick={() => onCollateralChange(amt)}
            >
              ${amt === "1000" ? "1,000" : amt}
            </button>
          ))}
        </fieldset>
      </div>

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
          disabled={connected ? !canSubmit : false}
          onClick={connected ? onSubmitOrder : onConnect}
        >
          {ctaLabel}
        </button>

        {canDeposit ? (
          <button
            type="button"
            className={styles["perpSecondary"]}
            onClick={() => onDeposit(active.venue)}
          >
            Deposit {collateralUsd || "0"} USDC to {venueDisplayName(active.venue)}
          </button>
        ) : null}
      </div>

      {execState.phase === "signing" ? (
        <p className={styles["perpStatus"]} role="status">
          {execState.summary}
        </p>
      ) : null}

      {execState.phase === "done" ? (
        <div className={styles["perpSuccess"]} role="status">
          <div className={styles["perpSuccessHead"]}>
            <strong>Order submitted!</strong>
            <button type="button" className={styles["perpDismiss"]} onClick={onDismissExec}>
              Dismiss
            </button>
          </div>
          <span>{execState.summary}</span>
          {doneTxHref !== null && execState.signature !== null ? (
            <ExternalLink href={doneTxHref} title={execState.signature}>
              View on Solscan ({shortAddress(execState.signature)})
            </ExternalLink>
          ) : execState.venueOrderId !== null ? (
            <span className={styles["perpOrderMeta"]}>Order ID: {execState.venueOrderId}</span>
          ) : null}
        </div>
      ) : null}

      {execState.phase === "error" ? (
        <div className={styles["perpErrorRow"]} role="alert">
          <span>{execState.message}</span>
          <button type="button" className={styles["perpDismiss"]} onClick={onDismissExec}>
            Dismiss
          </button>
        </div>
      ) : null}

      {guardrails !== null ? (
        <p className={styles["perpGuard"]}>
          Max {guardrails.maxLeverage}x · Max notional $
          {guardrails.maxNotionalUsd.toLocaleString("en-US")} ·{" "}
          <Link href="/perps" className={styles["profileLink"]}>
            Perps terminal ↗
          </Link>
        </p>
      ) : null}

      {positions.length > 0 ? (
        <div className={styles["posBox"]}>
          <span className={styles["posTitle"]}>Open {symbol} positions</span>
          <ul className={styles["posList"]}>
            {positions.map((pos) => (
              <li key={`${pos.venue}-${pos.side}`} className={styles["posItem"]}>
                <span>
                  {venueDisplayName(pos.venue)} · {pos.side === "long" ? "Long" : "Short"}{" "}
                  {pos.sizeBase}
                </span>
                <span className={styles["posRight"]}>
                  <span>{formatDecimalUsd(pos.unrealizedPnlUsd)}</span>
                  <button
                    type="button"
                    className={styles["posCloseBtn"]}
                    disabled={busy || !connected}
                    onClick={() => onClosePosition(pos)}
                  >
                    Close
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
