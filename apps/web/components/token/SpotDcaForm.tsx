"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import { useWalletSigner } from "../../lib/wallet/WalletProvider";
import styles from "./BuyBox.module.css";
import { formatTokenRaw } from "./spot-advanced-math";
import { executeSpotDcaOrder, formatDcaInterval } from "./spot-dca-exec";

const INTERVALS = [
  { label: "Hourly", seconds: 3_600 },
  { label: "Daily", seconds: 86_400 },
  { label: "Weekly", seconds: 7 * 86_400 },
] as const;

const CYCLE_COUNTS = [2, 4, 8, 12] as const;

export interface SpotDcaFormProps {
  readonly sellToken: TokenInfo;
  readonly buyToken: TokenInfo;
  readonly sellRaw: bigint | null;
  readonly connected: boolean;
  readonly onConnect: () => void;
}

/** Non-custodial Recurring DCA form wired to Jupiter Recurring (`/api/v1/orders/dca/*`). */
export function SpotDcaForm({
  sellToken,
  buyToken,
  sellRaw,
  connected,
  onConnect,
}: SpotDcaFormProps) {
  const signer = useWalletSigner();
  const [intervalSec, setIntervalSec] = useState<number>(86_400);
  const [cycles, setCycles] = useState<number>(4);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  const perCycleRaw = sellRaw !== null && cycles >= 2 ? sellRaw / BigInt(cycles) : null;
  const totalDays = Math.round(((cycles - 1) * intervalSec) / 86_400);
  const spanLabel =
    totalDays >= 1
      ? `~${totalDays}d total`
      : `~${Math.max(1, Math.round(((cycles - 1) * intervalSec) / 3_600))}h total`;

  const handleStart = async () => {
    if (!connected || signer === null) {
      onConnect();
      return;
    }
    if (sellRaw === null || perCycleRaw === null || perCycleRaw <= 0n) return;
    setBusy(true);
    setNote(null);
    const res = await executeSpotDcaOrder({
      inputMint: sellToken.mint,
      outputMint: buyToken.mint,
      inAmount: sellRaw.toString(),
      numberOfOrders: cycles,
      intervalSeconds: intervalSec,
      signer,
    });
    setBusy(false);
    setNote(
      res.ok
        ? {
            ok: true,
            text: `Recurring DCA active (${cycles}× ${formatDcaInterval(intervalSec)})${res.signature ? ` · tx ${res.signature.slice(0, 8)}…` : ""}`,
          }
        : { ok: false, text: res.error ?? "Could not start DCA schedule." },
    );
  };

  return (
    <div className={styles["orderControls"]}>
      <div className={styles["subCard"]}>
        <div className={styles["subCardHead"]}>
          <span>Frequency</span>
          <fieldset className={styles["laneGroup"]}>
            {INTERVALS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                disabled={busy}
                aria-pressed={intervalSec === opt.seconds}
                className={cx(
                  styles["laneBtn"],
                  intervalSec === opt.seconds && styles["laneBtnOn"],
                )}
                onClick={() => setIntervalSec(opt.seconds)}
              >
                {opt.label}
              </button>
            ))}
          </fieldset>
        </div>

        <div className={styles["subCardHead"]}>
          <span>Orders</span>
          <fieldset className={styles["laneGroup"]}>
            {CYCLE_COUNTS.map((n) => (
              <button
                key={n}
                type="button"
                disabled={busy}
                aria-pressed={cycles === n}
                className={cx(styles["laneBtn"], cycles === n && styles["laneBtnOn"])}
                onClick={() => setCycles(n)}
              >
                {n}×
              </button>
            ))}
          </fieldset>
        </div>

        <div className={styles["tpslStats"]}>
          <span className={styles["tpslRr"]}>Per order · {spanLabel}</span>
          <span>
            {perCycleRaw !== null && perCycleRaw > 0n
              ? `${formatTokenRaw(perCycleRaw, sellToken.decimals)} ${sellToken.symbol}`
              : "—"}
          </span>
        </div>
      </div>

      {note !== null ? (
        <p className={note.ok ? styles["perpNote"] : styles["perpError"]} role="status">
          {note.text}
        </p>
      ) : null}

      <button
        type="button"
        className={styles["perpCta"]}
        disabled={busy || (connected && (perCycleRaw === null || perCycleRaw <= 0n))}
        onClick={() => void handleStart()}
      >
        {!connected
          ? "Sign in to start DCA"
          : busy
            ? "Confirming DCA schedule…"
            : `Auto-buy ${buyToken.symbol} · ${cycles}× ${formatDcaInterval(intervalSec)}`}
      </button>
    </div>
  );
}
