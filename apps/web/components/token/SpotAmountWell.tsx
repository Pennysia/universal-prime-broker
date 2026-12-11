"use client";

import { parseAmountInput } from "@upb/core/amount-input";
import type { WalletBalances } from "@upb/core/contract/balances";
import { formatAmount } from "@upb/core/format";
import type { TokenInfo } from "@upb/core/model/amount";
import type { ReactNode } from "react";
import { useState } from "react";
import { formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { AmountInput } from "../trade/AmountInput";
import { TokenLogo } from "../ui/TokenLogo";
import {
  balanceForMint,
  estimateUsd,
  PCT_SHORTCUTS,
  percentOfRaw,
  rawToInputText,
  spendableBalance,
} from "./amount-math";
import styles from "./BuyBox.module.css";

export interface SpotAmountWellProps {
  readonly side: "buy" | "sell";
  readonly payToken: TokenInfo;
  readonly amount: string;
  readonly locked: boolean;
  readonly connected: boolean;
  readonly balances: WalletBalances | null;
  readonly marketByMint: ReadonlyMap<string, TokenMarketData>;
  readonly counterPicker: ReactNode;
  readonly onAmountChange: (next: string) => void;
  readonly onTouch: () => void;
}

/** Spot amount input well with USD estimate, hover-reveal BigInt % chips, and token picker. */
export function SpotAmountWell({
  side,
  payToken,
  amount,
  locked,
  connected,
  balances,
  marketByMint,
  counterPicker,
  onAmountChange,
  onTouch,
}: SpotAmountWellProps) {
  const [pctSelected, setPctSelected] = useState<bigint | null>(null);
  const sellBalance = connected ? balanceForMint(balances, payToken.mint) : null;
  const spendable = spendableBalance(sellBalance, payToken.mint);
  const knowsBalance = connected && spendable !== null;
  const canPct = spendable !== null && spendable > 0n;

  const parsed = amount.trim() === "" ? null : parseAmountInput(amount, payToken.decimals);
  const sellRaw = parsed?.ok && parsed.raw > 0n ? parsed.raw : null;
  const sellUsdEst = estimateUsd(
    sellRaw,
    payToken.decimals,
    marketByMint.get(payToken.mint)?.priceUsd ?? null,
  );

  const applyPct = (pct: bigint) => {
    if (spendable === null || spendable <= 0n || locked) return;
    setPctSelected(pct);
    onTouch();
    onAmountChange(rawToInputText(percentOfRaw(spendable, pct), payToken.decimals));
  };

  return (
    <div className={cx(styles["amount"], knowsBalance && styles["amountPcts"])}>
      <div className={styles["amountTop"]}>
        <span className={styles["usdEst"]} aria-live="polite">
          {sellRaw === null ? "" : sellUsdEst !== null ? `≈ ${formatUsd(sellUsdEst)}` : "—"}
        </span>
        <span className={styles["amountAvail"]}>
          {sellBalance !== null ? (
            <span className={styles["amountBalance"]}>
              {formatAmount(sellBalance, payToken.decimals)} {payToken.symbol} available
            </span>
          ) : null}
          {knowsBalance ? (
            <fieldset className={styles["pctRow"]}>
              <legend className={styles["srOnly"]}>Amount as a share of balance</legend>
              {PCT_SHORTCUTS.map(({ pct, label }) => (
                <button
                  key={label}
                  type="button"
                  className={cx(styles["pctChip"], pctSelected === pct && styles["pctChipOn"])}
                  disabled={locked || !canPct}
                  aria-label={pct === 100n ? "Max" : `${label} of balance`}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => applyPct(pct)}
                >
                  {label}
                </button>
              ))}
            </fieldset>
          ) : null}
        </span>
      </div>

      <div className={styles["amountMain"]}>
        <div className={styles["amountInputWrap"]}>
          <AmountInput
            label={`Sell amount in ${payToken.symbol}`}
            value={amount}
            decimals={payToken.decimals}
            disabled={locked}
            onChange={(next) => {
              setPctSelected(null);
              onTouch();
              onAmountChange(next);
            }}
          />
        </div>
        <div className={styles["amountSide"]}>
          {side === "buy" ? (
            counterPicker
          ) : (
            <span className={styles["staticToken"]}>
              <TokenLogo
                url={payToken.logoUrl}
                mint={payToken.mint}
                symbol={payToken.symbol}
                size={22}
              />
              <span>{payToken.symbol}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
