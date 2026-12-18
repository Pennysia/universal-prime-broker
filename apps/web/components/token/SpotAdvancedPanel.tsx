"use client";

import { parseAmountInput } from "@upb/core/amount-input";
import type { ExecutionMode } from "@upb/core/contract/order";
import type { TokenInfo } from "@upb/core/model/amount";
import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import { useWalletSigner } from "../../lib/wallet/WalletProvider";
import styles from "./BuyBox.module.css";
import { nudgePriceByBps } from "./perp-tpsl-math";
import { SpotDcaForm } from "./SpotDcaForm";
import { SpotSmartFillForm } from "./SpotSmartFillForm";
import { executeSpotLimitOrder } from "./spot-advanced-exec";
import { computeLimitTakingAmount, formatTokenRaw } from "./spot-advanced-math";

export type SpotTradeMode = "swap" | "limit" | "dca" | "smart_fill";

const LIMIT_NUDGES = [
  { label: "-5%", bps: -500n },
  { label: "-2%", bps: -200n },
  { label: "Mkt", bps: 0n },
  { label: "+2%", bps: 200n },
  { label: "+5%", bps: 500n },
] as const;

const EXPIRY_OPTIONS = [
  { label: "1d", seconds: 86_400 },
  { label: "7d", seconds: 7 * 86_400 },
  { label: "30d", seconds: 30 * 86_400 },
  { label: "Never", seconds: 0 },
] as const;

export interface SpotAdvancedPanelProps {
  readonly mode: "limit" | "dca" | "smart_fill";
  readonly side: "buy" | "sell";
  readonly baseToken: TokenInfo;
  readonly sellToken: TokenInfo;
  readonly buyToken: TokenInfo;
  readonly amountText: string;
  readonly slippageBps: number;
  readonly executionMode: ExecutionMode;
  readonly basePriceUsd: number | null;
  readonly counterPriceUsd: number | null;
  readonly connected: boolean;
  readonly onConnect: () => void;
}

/** Formats a positive finite JS price without scientific notation (e.g. 5e-7 -> "0.0000005"). */
function toPlainPriceString(n: number | null): string | null {
  if (n === null || !Number.isFinite(n) || n <= 0) return null;
  const raw = n >= 1 ? n.toFixed(6) : n.toFixed(12);
  return raw.replace(/\.?0+$/, "");
}

/** Spot Limit Order (Jupiter Trigger) & Spot Smart Fill (micro-slicing) controls. */
export function SpotAdvancedPanel(props: SpotAdvancedPanelProps) {
  const {
    mode,
    side,
    baseToken,
    sellToken,
    buyToken,
    amountText,
    basePriceUsd,
    counterPriceUsd,
    connected,
    onConnect,
  } = props;
  const signer = useWalletSigner();
  const basePriceStr = toPlainPriceString(basePriceUsd);
  // Fail closed (Hard Rule 3): never default an unknown counter token price to "$1".
  const counterPriceStr = toPlainPriceString(counterPriceUsd);

  const [limitPrice, setLimitPrice] = useState(() =>
    basePriceStr !== null ? (nudgePriceByBps(basePriceStr, 0n) ?? "") : "",
  );
  const [expirySecs, setExpirySecs] = useState<number>(7 * 86_400);
  const [limitBusy, setLimitBusy] = useState(false);
  const [limitNote, setLimitNote] = useState<{ ok: boolean; text: string } | null>(null);

  const parsedSell = parseAmountInput(amountText, sellToken.decimals);
  const sellRaw = parsedSell.ok && parsedSell.raw > 0n ? parsedSell.raw : null;

  if (mode === "dca") {
    return (
      <SpotDcaForm
        sellToken={sellToken}
        buyToken={buyToken}
        sellRaw={sellRaw}
        connected={connected}
        onConnect={onConnect}
      />
    );
  }

  if (mode === "smart_fill") {
    return (
      <SpotSmartFillForm
        sellToken={sellToken}
        buyToken={buyToken}
        sellRaw={sellRaw}
        slippageBps={props.slippageBps}
        executionMode={props.executionMode}
        connected={connected}
        onConnect={onConnect}
      />
    );
  }

  const takingRaw =
    sellRaw !== null && counterPriceStr !== null
      ? computeLimitTakingAmount({
          side,
          sellRaw,
          sellDecimals: sellToken.decimals,
          buyDecimals: buyToken.decimals,
          targetPriceUsd: limitPrice,
          counterPriceUsd: counterPriceStr,
        })
      : null;

  const placeLimit = async () => {
    if (!connected || signer === null) {
      onConnect();
      return;
    }
    if (sellRaw === null || takingRaw === null) return;
    setLimitBusy(true);
    setLimitNote(null);
    const expiredAt = expirySecs > 0 ? Math.floor(Date.now() / 1000) + expirySecs : undefined;
    const res = await executeSpotLimitOrder({
      inputMint: sellToken.mint,
      outputMint: buyToken.mint,
      makingAmount: sellRaw.toString(),
      takingAmount: takingRaw.toString(),
      expiredAt,
      signer,
    });
    setLimitBusy(false);
    setLimitNote(
      res.ok
        ? {
            ok: true,
            text: `Limit order active${res.signature ? ` · tx ${res.signature.slice(0, 8)}…` : ""}`,
          }
        : { ok: false, text: res.error ?? "Limit order failed" },
    );
  };

  return (
    <div className={styles["orderControls"]}>
      <div className={styles["subCard"]}>
        <div className={styles["subCardHead"]}>
          <span>Target {baseToken.symbol} price (USD)</span>
          <div className={styles["miniChipRow"]}>
            {basePriceStr !== null
              ? LIMIT_NUDGES.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    disabled={limitBusy}
                    className={styles["miniChip"]}
                    onClick={() => {
                      const v = nudgePriceByBps(basePriceStr, s.bps);
                      if (v !== null) setLimitPrice(v);
                    }}
                  >
                    {s.label}
                  </button>
                ))
              : null}
          </div>
        </div>
        <input
          type="text"
          inputMode="decimal"
          aria-label="Target limit price USD"
          placeholder="0.00"
          disabled={limitBusy}
          className={styles["subInput"]}
          value={limitPrice}
          onChange={(e) => {
            const next = e.target.value.replace(/[^0-9.]/g, "").slice(0, 14);
            if (next === "" || /^\d*\.?\d*$/.test(next)) setLimitPrice(next);
          }}
        />
        <div className={styles["subCardHead"]}>
          <span>Expiry</span>
          <fieldset className={styles["laneGroup"]}>
            {EXPIRY_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                disabled={limitBusy}
                aria-pressed={expirySecs === opt.seconds}
                className={cx(styles["laneBtn"], expirySecs === opt.seconds && styles["laneBtnOn"])}
                onClick={() => setExpirySecs(opt.seconds)}
              >
                {opt.label}
              </button>
            ))}
          </fieldset>
        </div>
        <div className={styles["tpslStats"]}>
          <span className={styles["tpslRr"]}>Target receive</span>
          <span>
            {takingRaw !== null
              ? `${formatTokenRaw(takingRaw, buyToken.decimals)} ${buyToken.symbol}`
              : "—"}
          </span>
        </div>
      </div>

      {limitNote !== null ? (
        <p className={limitNote.ok ? styles["perpNote"] : styles["perpError"]} role="status">
          {limitNote.text}
        </p>
      ) : null}

      <button
        type="button"
        className={styles["perpCta"]}
        disabled={limitBusy || (connected && (sellRaw === null || takingRaw === null))}
        onClick={() => void placeLimit()}
      >
        {!connected
          ? "Sign in to place limit order"
          : limitBusy
            ? "Confirming limit order…"
            : `Place Spot Limit ${side === "buy" ? "Buy" : "Sell"} ${baseToken.symbol}`}
      </button>
    </div>
  );
}
