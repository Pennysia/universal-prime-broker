"use client";

import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import { txUrl } from "../../lib/ui/links";
import type { WalletSigner } from "../../lib/wallet/signing";
import { executePerpAction, type PerpExecState } from "../token/perp-exec";
import styles from "./Account.module.css";

const MARGIN_VENUES = [
  { id: "pacifica", label: "Pacifica" },
  { id: "bulk", label: "Bulk" },
] as const;

type MarginVenueId = (typeof MARGIN_VENUES)[number]["id"];

const PRESETS = ["25", "100", "500"] as const;
const VALID_AMOUNT = /^\d{1,8}(\.\d{1,4})?$/;
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface PortfolioPerpMarginBarProps {
  readonly signer: WalletSigner | null;
  readonly onComplete?: (() => void) | undefined;
  readonly fetchFn?: typeof fetch;
}

/** Inline non-custodial USDC deposit / withdraw bar for cross-margin perp vaults on `/portfolio`. */
export function PortfolioPerpMarginBar({
  signer,
  onComplete,
  fetchFn = defaultFetch,
}: PortfolioPerpMarginBarProps) {
  const [venue, setVenue] = useState<MarginVenueId>("pacifica");
  const [amount, setAmount] = useState<string>("100");
  const [execState, setExecState] = useState<PerpExecState>({ phase: "idle" });

  const busy =
    execState.phase === "building" ||
    execState.phase === "signing" ||
    execState.phase === "submitting";
  const clean = amount.trim();
  const validAmount = VALID_AMOUNT.test(clean) && !/^0+(\.0+)?$/.test(clean);
  const canAct = signer !== null && !busy && validAmount;

  const runAction = async (action: "deposit" | "withdraw") => {
    if (signer === null || !validAmount || busy) return;
    const res = await executePerpAction(
      { venue, action, symbol: "SOL", collateralUsd: clean, wallet: signer.address },
      signer,
      setExecState,
      fetchFn,
    );
    if (res !== null) onComplete?.();
  };

  const doneLink =
    execState.phase === "done" && execState.signature !== null ? txUrl(execState.signature) : null;

  return (
    <div className={styles["marginBar"]}>
      <div className={styles["marginBarTop"]}>
        <fieldset className={styles["marginVenueTabs"]} aria-label="Perps margin vault">
          {MARGIN_VENUES.map((v) => (
            <button
              key={v.id}
              type="button"
              disabled={busy}
              aria-pressed={venue === v.id}
              className={cx(styles["marginVenueBtn"], venue === v.id && styles["marginVenueBtnOn"])}
              onClick={() => setVenue(v.id)}
            >
              {v.label}
            </button>
          ))}
        </fieldset>
        <span className={styles["marginHint"]}>
          Jupiter Perps &amp; GMTrade use wallet USDC directly (no vault deposit needed)
        </span>
      </div>

      <div className={styles["marginControls"]}>
        <label className={styles["marginInputWrap"]}>
          <span className={styles["marginInputLabel"]}>USDC</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label="Margin USDC amount"
            className={styles["marginInput"]}
            value={amount}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.value.replace(/[^0-9.]/g, "").slice(0, 12);
              if (next === "" || /^\d*\.?\d*$/.test(next)) setAmount(next);
            }}
          />
        </label>
        <div className={styles["marginPresets"]}>
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={busy}
              className={cx(styles["marginPreset"], amount === preset && styles["marginPresetOn"])}
              onClick={() => setAmount(preset)}
            >
              ${preset}
            </button>
          ))}
        </div>
        <div className={styles["marginBtns"]}>
          <button
            type="button"
            className={styles["marginActionBtn"]}
            disabled={!canAct}
            onClick={() => void runAction("deposit")}
          >
            {busy ? "Working…" : "Deposit USDC"}
          </button>
          <button
            type="button"
            className={styles["ghostBtn"]}
            disabled={!canAct}
            onClick={() => void runAction("withdraw")}
          >
            Withdraw
          </button>
        </div>
      </div>

      {execState.phase === "signing" ? (
        <p className={styles["marginStatus"]} role="status">
          {execState.summary}
        </p>
      ) : execState.phase === "done" ? (
        <p className={styles["closeOk"]} role="status">
          {execState.summary}
          {doneLink !== null ? (
            <>
              {" · "}
              <a href={doneLink} target="_blank" rel="noopener noreferrer">
                Solscan ↗
              </a>
            </>
          ) : execState.venueOrderId !== null ? (
            ` · #${execState.venueOrderId}`
          ) : null}
        </p>
      ) : execState.phase === "error" ? (
        <p className={styles["marginErr"]} role="alert">
          {execState.message}
        </p>
      ) : null}
    </div>
  );
}
