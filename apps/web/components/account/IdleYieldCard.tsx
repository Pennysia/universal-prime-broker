"use client";

/**
 * Non-custodial Idle-SOL Yield panel for `/profile`:
 * detects native SOL above a safe 0.05 SOL gas buffer and offers 1-click best-price
 * staking routes into audited Solana LSTs via Sanctum & 43 spot venues.
 */
import type { WalletBalances } from "@upb/core/contract/balances";
import { formatAmount } from "@upb/core/format";
import Link from "next/link";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./IdleYieldCard.module.css";
import { computeIdleYieldPlan } from "./idle-yield";

export interface IdleYieldCardProps {
  readonly balances: WalletBalances | null | undefined;
  readonly tokens: readonly EnrichedToken[];
}

export function IdleYieldCard({ balances, tokens }: IdleYieldCardProps) {
  const plan = computeIdleYieldPlan(balances, tokens);
  if (plan === null) return null;

  const hasIdle = plan.stakeableLamports > 0n;
  const stakeableText = hasIdle ? formatAmount(plan.stakeableLamports, 9) : null;

  return (
    <section className={styles["card"]} aria-label="Idle SOL liquid staking yield">
      <div className={styles["head"]}>
        <h3 className={styles["title"]}>
          {hasIdle ? "Put Idle SOL to Work" : "Yield-Bearing Staked SOL"}
        </h3>
        {hasIdle && stakeableText !== null ? (
          <span className={styles["badge"]}>{stakeableText} SOL</span>
        ) : plan.existingLstUsd !== null ? (
          <span className={styles["badge"]}>{formatUsd(plan.existingLstUsd)}</span>
        ) : null}
      </div>

      <p className={styles["desc"]}>
        {hasIdle
          ? `Stake idle SOL into non-custodial Solana LSTs via Sanctum & 43 venues (0.05 SOL stays reserved for gas).`
          : `You hold ${plan.existingLstCount} liquid staking ${plan.existingLstCount === 1 ? "token" : "tokens"} accruing staking rewards on-chain.`}
      </p>

      <ul className={styles["list"]}>
        {plan.options.map((opt) => (
          <li key={opt.mint}>
            <Link href={tokenPath(opt.symbol)} className={styles["row"]} prefetch={false}>
              <span className={styles["left"]}>
                <TokenLogo url={opt.logoUrl} mint={opt.mint} symbol={opt.symbol} size={24} />
                <span className={styles["names"]}>
                  <span className={styles["sym"]}>{opt.symbol}</span>
                  <span className={styles["sub"]}>
                    {opt.solPerLst !== null ? `1 = ${opt.solPerLst.toFixed(3)} SOL` : opt.name}
                    {opt.liquidityUsd !== null ? ` · ${formatCompact(opt.liquidityUsd)} liq` : ""}
                  </span>
                </span>
              </span>
              <span className={styles["action"]}>Stake →</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
