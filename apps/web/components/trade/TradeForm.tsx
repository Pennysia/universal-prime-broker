"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import { type RankedBy, rankMetric } from "@upb/core/rank";
import type { TradeInputs } from "../../lib/trade/store";
import { Amount } from "../ui/Amount";
import { AmountInput } from "./AmountInput";
import { SlippageChips } from "./SlippageChips";
import { TokenSelect } from "./TokenSelect";
import styles from "./TradeForm.module.css";

export interface TradeFormProps {
  tokens: readonly TokenInfo[];
  inputs: TradeInputs;
  /** The selected offer and the metric the book ranks by: what the buy side shows. */
  offer: Offer | null;
  rankedBy: RankedBy;
  locked: boolean;
  onInputs: (patch: Partial<TradeInputs>) => void;
  onFlip: () => void;
}

/** Sell token and amount, the flip, the buy token with the selected offer's output, slippage. */
export function TradeForm({
  tokens,
  inputs,
  offer,
  rankedBy,
  locked,
  onInputs,
  onFlip,
}: TradeFormProps) {
  const { sell, buy } = inputs;
  return (
    <div className={styles["form"]}>
      <div className={styles["leg"]}>
        <span className={styles["legLabel"]}>Sell</span>
        <div className={styles["legRow"]}>
          <AmountInput
            label="Sell amount"
            value={inputs.amount}
            decimals={sell?.decimals ?? null}
            disabled={locked}
            onChange={(amount) => onInputs({ amount })}
          />
          <TokenSelect
            label="Sell token"
            tokens={tokens}
            value={sell}
            other={buy?.mint ?? null}
            disabled={locked}
            onPick={(token) => onInputs({ sell: token })}
          />
        </div>
      </div>
      <button
        type="button"
        className={styles["flip"]}
        aria-label="Flip tokens"
        disabled={locked}
        onClick={onFlip}
      >
        ↓
      </button>
      <div className={styles["leg"]}>
        <span className={styles["legLabel"]}>
          {rankedBy === "net" ? "Buy (net)" : "Buy (gross)"}
        </span>
        <div className={styles["legRow"]}>
          <span className={styles["out"]}>
            {offer === null ? (
              <Amount raw={null} decimals={null} why="No offer yet" />
            ) : (
              <Amount
                raw={rankMetric(offer, rankedBy)}
                decimals={buy?.decimals ?? null}
                why="A fee could not be priced"
              />
            )}
          </span>
          <TokenSelect
            label="Buy token"
            tokens={tokens}
            value={buy}
            other={sell?.mint ?? null}
            disabled={locked}
            onPick={(token) => onInputs({ buy: token })}
          />
        </div>
      </div>
      <SlippageChips
        value={inputs.slippageBps}
        disabled={locked}
        onChange={(slippageBps) => onInputs({ slippageBps })}
      />
    </div>
  );
}
