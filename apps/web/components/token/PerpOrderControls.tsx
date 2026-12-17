"use client";

import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./BuyBox.module.css";
import {
  type ClientTpslSummary,
  nudgePriceByBps,
  type PerpOrderType,
  type PerpTimeInForce,
} from "./perp-tpsl-math";

const TIF_CHOICES: readonly { readonly id: PerpTimeInForce; readonly label: string }[] = [
  { id: "GTC", label: "GTC" },
  { id: "ALO", label: "Post-Only" },
  { id: "IOC", label: "IOC" },
];

const TP_PCT_STEPS = [
  { label: "+5%", bps: 500n },
  { label: "+10%", bps: 1_000n },
  { label: "+25%", bps: 2_500n },
] as const;

const SL_PCT_STEPS = [
  { label: "-2%", bps: -200n },
  { label: "-5%", bps: -500n },
  { label: "-10%", bps: -1_000n },
] as const;

export interface PerpOrderControlsProps {
  readonly side: "buy" | "sell";
  readonly busy: boolean;
  readonly refPriceUsd: string | null;
  readonly orderType: PerpOrderType;
  readonly limitPriceUsd: string;
  readonly tif: PerpTimeInForce;
  readonly takeProfitPriceUsd: string;
  readonly stopLossPriceUsd: string;
  readonly tpslSummary: ClientTpslSummary;
  readonly onOrderTypeChange: (next: PerpOrderType) => void;
  readonly onLimitPriceChange: (next: string) => void;
  readonly onTifChange: (next: PerpTimeInForce) => void;
  readonly onTakeProfitChange: (next: string) => void;
  readonly onStopLossChange: (next: string) => void;
}

const LIMIT_NUDGES = [
  { label: "-0.5%", bps: -50n },
  { label: "Mid", bps: 0n },
  { label: "+0.5%", bps: 50n },
] as const;

function cleanDecimalInput(raw: string): string | null {
  const next = raw.replace(/[^0-9.]/g, "").slice(0, 14);
  return next === "" || /^\d*\.?\d*$/.test(next) ? next : null;
}

function NudgeChips(props: {
  readonly basePrice: string | null;
  readonly steps: readonly { readonly label: string; readonly bps: bigint }[];
  readonly sign?: bigint;
  readonly disabled: boolean;
  readonly onPick: (next: string) => void;
}) {
  if (props.basePrice === null) return null;
  const sign = props.sign ?? 1n;
  return (
    <div className={styles["miniChipRow"]}>
      {props.steps.map((s) => (
        <button
          key={s.label}
          type="button"
          disabled={props.disabled}
          className={styles["miniChip"]}
          onClick={() => {
            const v = nudgePriceByBps(props.basePrice as string, s.bps * sign);
            if (v !== null) props.onPick(v);
          }}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Market / Limit selector, Limit price + TIF controls, and collapsible Take-Profit / Stop-Loss
 * inputs with live bigint PnL & R:R estimation.
 */
export function PerpOrderControls({
  side,
  busy,
  refPriceUsd,
  orderType,
  limitPriceUsd,
  tif,
  takeProfitPriceUsd,
  stopLossPriceUsd,
  tpslSummary,
  onOrderTypeChange,
  onLimitPriceChange,
  onTifChange,
  onTakeProfitChange,
  onStopLossChange,
}: PerpOrderControlsProps) {
  const hasTpsl = takeProfitPriceUsd.trim() !== "" || stopLossPriceUsd.trim() !== "";
  const [tpslOpen, setTpslOpen] = useState(hasTpsl);
  const sign = side === "buy" ? 1n : -1n;
  const anchorPrice =
    orderType === "limit" && limitPriceUsd.trim() !== "" ? limitPriceUsd : refPriceUsd;

  return (
    <div className={styles["orderControls"]}>
      <div className={styles["orderTypeBar"]}>
        <fieldset className={styles["laneGroup"]}>
          <legend className={styles["srOnly"]}>Perps order type</legend>
          <button
            type="button"
            disabled={busy}
            aria-pressed={orderType === "market"}
            className={cx(styles["laneBtn"], orderType === "market" && styles["laneBtnOn"])}
            onClick={() => onOrderTypeChange("market")}
          >
            Market
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={orderType === "limit"}
            className={cx(styles["laneBtn"], orderType === "limit" && styles["laneBtnOn"])}
            onClick={() => {
              onOrderTypeChange("limit");
              if (limitPriceUsd.trim() === "" && refPriceUsd !== null) {
                const mid = nudgePriceByBps(refPriceUsd, 0n);
                if (mid !== null) onLimitPriceChange(mid);
              }
            }}
          >
            Limit
          </button>
        </fieldset>

        <button
          type="button"
          disabled={busy}
          aria-expanded={tpslOpen}
          className={cx(styles["tpslToggle"], (tpslOpen || hasTpsl) && styles["tpslToggleOn"])}
          onClick={() => setTpslOpen((prev) => !prev)}
        >
          TP / SL{hasTpsl ? " · Active" : ""}
        </button>
      </div>

      {orderType === "limit" ? (
        <div className={styles["subCard"]}>
          <div className={styles["subCardHead"]}>
            <span>Limit price (USD)</span>
            <NudgeChips
              basePrice={refPriceUsd}
              steps={LIMIT_NUDGES}
              disabled={busy}
              onPick={onLimitPriceChange}
            />
          </div>
          <div className={styles["subInputRow"]}>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-label="Limit price USD"
              placeholder="0.00"
              disabled={busy}
              className={styles["subInput"]}
              value={limitPriceUsd}
              onChange={(e) => {
                const clean = cleanDecimalInput(e.target.value);
                if (clean !== null) onLimitPriceChange(clean);
              }}
            />
            <fieldset className={styles["laneGroup"]}>
              <legend className={styles["srOnly"]}>Time in force</legend>
              {TIF_CHOICES.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busy}
                  aria-pressed={tif === opt.id}
                  className={cx(styles["laneBtn"], tif === opt.id && styles["laneBtnOn"])}
                  onClick={() => onTifChange(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </fieldset>
          </div>
        </div>
      ) : null}

      {tpslOpen ? (
        <div className={styles["subCard"]}>
          <div className={styles["tpslGrid"]}>
            <div className={styles["tpslField"]}>
              <div className={styles["subCardHead"]}>
                <span>Take Profit</span>
                <NudgeChips
                  basePrice={anchorPrice}
                  steps={TP_PCT_STEPS}
                  sign={sign}
                  disabled={busy}
                  onPick={onTakeProfitChange}
                />
              </div>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Take profit price USD"
                placeholder="Optional USD"
                disabled={busy}
                className={styles["subInput"]}
                value={takeProfitPriceUsd}
                onChange={(e) => {
                  const clean = cleanDecimalInput(e.target.value);
                  if (clean !== null) onTakeProfitChange(clean);
                }}
              />
            </div>

            <div className={styles["tpslField"]}>
              <div className={styles["subCardHead"]}>
                <span>Stop Loss</span>
                <NudgeChips
                  basePrice={anchorPrice}
                  steps={SL_PCT_STEPS}
                  sign={sign}
                  disabled={busy}
                  onPick={onStopLossChange}
                />
              </div>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Stop loss price USD"
                placeholder="Optional USD"
                disabled={busy}
                className={styles["subInput"]}
                value={stopLossPriceUsd}
                onChange={(e) => {
                  const clean = cleanDecimalInput(e.target.value);
                  if (clean !== null) onStopLossChange(clean);
                }}
              />
            </div>
          </div>

          {tpslSummary.estTpUsd !== null || tpslSummary.estSlUsd !== null ? (
            <div className={styles["tpslStats"]}>
              {tpslSummary.estTpUsd !== null ? (
                <span className={styles["tpslPos"]}>TP {tpslSummary.estTpUsd}</span>
              ) : null}
              {tpslSummary.estSlUsd !== null ? (
                <span className={styles["tpslNeg"]}>SL {tpslSummary.estSlUsd}</span>
              ) : null}
              {tpslSummary.riskReward !== null ? (
                <span className={styles["tpslRr"]}>R:R {tpslSummary.riskReward}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {tpslSummary.error !== null ? (
        <p className={styles["perpError"]} role="alert">
          {tpslSummary.error}
        </p>
      ) : null}
    </div>
  );
}
