"use client";

/**
 * Perpetual order panel rendered inside the unified BuyBox when `leverage > 1x`:
 * USDC margin input, quick `$25 / $100 / $500 / $1,000` presets, live cross-venue preview
 * (`Pacifica`, `Phoenix Perps`, `Jupiter Perps`), venue selector, guardrails, and connected
 * wallet open positions for this market.
 */

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import styles from "./BuyBox.module.css";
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
  readonly onCollateralChange: (next: string) => void;
  readonly onSelectVenue: (venue: PerpsVenueId) => void;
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
  onCollateralChange,
  onSelectVenue,
}: PerpTradeBoxProps) {
  const active = previews.find((item) => item.venue === selectedVenue) ?? previews[0] ?? null;
  const sideLabel = side === "buy" ? "Long" : "Short";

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
                <span>{formatDecimalUsd(pos.unrealizedPnlUsd)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
