"use client";

import type { ExecutionMode } from "@upb/core/contract/order";
import type { TokenInfo } from "@upb/core/model/amount";
import { useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { useWalletSigner } from "../../lib/wallet/WalletProvider";
import styles from "./BuyBox.module.css";
import { executeSmartFillSlices, type SmartFillSliceStatus } from "./spot-advanced-exec";
import { formatTokenRaw, splitSwapSlices } from "./spot-advanced-math";

const SLICE_COUNTS = [2, 3, 4, 5] as const;

export interface SpotSmartFillFormProps {
  readonly sellToken: TokenInfo;
  readonly buyToken: TokenInfo;
  readonly sellRaw: bigint | null;
  readonly slippageBps: number;
  readonly executionMode: ExecutionMode;
  readonly connected: boolean;
  readonly onConnect: () => void;
}

/** Spot Smart Fill micro-slicing (2–5 sequential non-custodial swaps) panel. */
export function SpotSmartFillForm({
  sellToken,
  buyToken,
  sellRaw,
  slippageBps,
  executionMode,
  connected,
  onConnect,
}: SpotSmartFillFormProps) {
  const signer = useWalletSigner();
  const [sliceCount, setSliceCount] = useState<number>(3);
  const [sliceBusy, setSliceBusy] = useState(false);
  const [sliceRows, setSliceRows] = useState<readonly SmartFillSliceStatus[]>([]);
  const stopRef = useRef(false);

  const slices = sellRaw !== null ? splitSwapSlices(sellRaw, sliceCount) : [];
  const perSliceText =
    slices[0] !== undefined
      ? `${formatTokenRaw(slices[0], sellToken.decimals)} ${sellToken.symbol}`
      : "—";

  const runSmartFill = async () => {
    if (!connected || signer === null) {
      onConnect();
      return;
    }
    if (slices.length < 2) return;
    stopRef.current = false;
    setSliceBusy(true);
    await executeSmartFillSlices({
      sellMint: sellToken.mint,
      buyMint: buyToken.mint,
      slices,
      slippageBps,
      executionMode,
      signer,
      isStopped: () => stopRef.current,
      onUpdate: setSliceRows,
    });
    setSliceBusy(false);
  };

  return (
    <div className={styles["orderControls"]}>
      <div className={styles["subCard"]}>
        <div className={styles["subCardHead"]}>
          <span>Micro-slices (TWAP)</span>
          <fieldset className={styles["laneGroup"]}>
            {SLICE_COUNTS.map((n) => (
              <button
                key={n}
                type="button"
                disabled={sliceBusy}
                aria-pressed={sliceCount === n}
                className={cx(styles["laneBtn"], sliceCount === n && styles["laneBtnOn"])}
                onClick={() => setSliceCount(n)}
              >
                {n}x
              </button>
            ))}
          </fieldset>
        </div>
        <div className={styles["tpslStats"]}>
          <span className={styles["tpslRr"]}>Size per slice</span>
          <span>{perSliceText}</span>
        </div>
        {sliceRows.length > 0 ? (
          <div className={styles["sliceList"]}>
            {sliceRows.map((r) => (
              <div key={r.index} className={styles["sliceRow"]}>
                <span>
                  Slice {r.index + 1}/{sliceRows.length}
                </span>
                <span className={r.phase === "error" ? styles["tpslNeg"] : styles["tpslRr"]}>
                  {r.phase === "submitted" && r.signature
                    ? `Sent · ${r.signature.slice(0, 6)}…`
                    : (r.error ?? r.phase)}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {sliceBusy ? (
        <button
          type="button"
          className={styles["perpSecondary"]}
          onClick={() => {
            stopRef.current = true;
          }}
        >
          Stop remaining slices
        </button>
      ) : null}

      <button
        type="button"
        className={styles["perpCta"]}
        disabled={sliceBusy || (connected && slices.length < 2)}
        onClick={() => void runSmartFill()}
      >
        {!connected
          ? "Sign in for Smart Fill"
          : sliceBusy
            ? "Executing slices…"
            : `Smart Fill in ${sliceCount} Slices`}
      </button>
    </div>
  );
}
