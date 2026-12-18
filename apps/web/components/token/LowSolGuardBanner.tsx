"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import Link from "next/link";
import { useDeposit } from "../account/DepositProvider";
import styles from "./LowSolGuardBanner.module.css";
import { assessSolGasReserve } from "./low-sol-guard";

export interface LowSolGuardBannerProps {
  readonly connected: boolean;
  readonly balances: WalletBalances | null;
}

/** Actionable pre-trade warning when a connected wallet lacks SOL for network gas & ATA rent. */
export function LowSolGuardBanner({ connected, balances }: LowSolGuardBannerProps) {
  const openDeposit = useDeposit();
  if (!connected) return null;
  const check = assessSolGasReserve(balances);
  if (check === null || !check.low) return null;

  return (
    <div className={styles["banner"]} role="status" aria-label="Low SOL gas warning">
      <p className={styles["text"]}>
        <strong>Low SOL for gas ({check.formattedSol} SOL).</strong> Keep at least 0.005 SOL for
        Solana network fees &amp; token account rent.
      </p>
      <div className={styles["actions"]}>
        {openDeposit !== null ? (
          <button type="button" className={styles["btn"]} onClick={() => openDeposit()}>
            Deposit SOL
          </button>
        ) : null}
        <Link href="/profile" className={styles["link"]}>
          Reclaim empty rent →
        </Link>
      </div>
    </div>
  );
}
