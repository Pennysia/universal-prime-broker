"use client";

import { parseAmountInput } from "@upb/core/amount-input";
import type { WalletBalances } from "@upb/core/contract/balances";
import type { MetaView } from "@upb/core/contract/meta";
import { formatAmount } from "@upb/core/format";
import type { TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import type { RankedBy } from "@upb/core/rank";
import { useState } from "react";
import { formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import type { CtaAction, CtaState, RiskTick as Tick } from "../../lib/trade/cta";
import type { TradeInputs } from "../../lib/trade/store";
import { cx } from "../../lib/ui/cx";
import type { WalletErrorCode } from "../../lib/wallet/store";
import { AmountInput } from "../trade/AmountInput";
import { RiskTick } from "../trade/RiskTick";
import { SwapButton } from "../trade/SwapButton";
import { TokenLogo } from "../ui/TokenLogo";
import { type PickerWallet, WalletPicker } from "../wallet/WalletPicker";
import {
  balanceForMint,
  estimateUsd,
  PCT_SHORTCUTS,
  percentOfRaw,
  rawToInputText,
  spendableBalance,
} from "./amount-math";
import styles from "./BuyBox.module.css";
import { BuyBoxDetails } from "./BuyBoxDetails";
import { TokenPickerDialog } from "./TokenPickerDialog";

export type TradeSide = "buy" | "sell";

export interface BuyBoxProps {
  readonly token: TokenInfo;
  readonly counterToken: TokenInfo;
  readonly counterOptions: readonly TokenInfo[];
  readonly side: TradeSide;
  readonly inputs: TradeInputs;
  readonly offer: Offer | null;
  readonly rankedBy: RankedBy;
  readonly loading: boolean;
  readonly locked: boolean;
  readonly quoteKey: string | null;
  readonly meta: MetaView | null;
  readonly balances: WalletBalances | null;
  readonly connected: boolean;
  readonly marketByMint: ReadonlyMap<string, TokenMarketData>;
  readonly tick: Tick | null;
  readonly cta: CtaState;
  readonly pickerOpen: boolean;
  readonly wallets: readonly PickerWallet[];
  readonly walletConnecting: string | null;
  readonly walletError: WalletErrorCode | null;
  readonly onSideChange: (side: TradeSide) => void;
  readonly onCounterPick: (counter: TokenInfo) => void;
  readonly onAmountChange: (amount: string) => void;
  readonly onSlippageChange: (bps: number) => void;
  readonly onTickChange: (tick: Tick | null) => void;
  readonly onAction: (action: CtaAction) => void;
  readonly onWalletPick: (name: string) => void;
  readonly onWalletCancel: () => void;
  readonly onTouch: () => void;
}

/**
 * Pennysia institutional BuyBox: Spot header with info tooltip, sliding Buy/Sell toggle,
 * hover-reveal BigInt percentage shortcuts, native TokenPickerDialog, collapsible You get
 * disclosure, RiskTick, and solid ink SwapButton wired to UPB's ctaState and order runner.
 */
export function BuyBox(props: BuyBoxProps) {
  const { token, counterToken, side, inputs, offer, locked, balances, connected, marketByMint } =
    props;
  const [pctSelected, setPctSelected] = useState<bigint | null>(null);

  const payToken = side === "buy" ? counterToken : token;
  const getToken = side === "buy" ? token : counterToken;
  const sellBalance = connected ? balanceForMint(balances, payToken.mint) : null;
  const spendable = spendableBalance(sellBalance, payToken.mint);
  const knowsBalance = connected && spendable !== null;
  const canPct = spendable !== null && spendable > 0n;

  const parsed =
    inputs.amount.trim() === "" ? null : parseAmountInput(inputs.amount, payToken.decimals);
  const sellRaw = parsed?.ok && parsed.raw > 0n ? parsed.raw : null;
  const sellUsdEst = estimateUsd(
    sellRaw,
    payToken.decimals,
    marketByMint.get(payToken.mint)?.priceUsd ?? null,
  );

  const applyPct = (pct: bigint) => {
    if (spendable === null || spendable <= 0n || locked) return;
    setPctSelected(pct);
    props.onTouch();
    props.onAmountChange(rawToInputText(percentOfRaw(spendable, pct), payToken.decimals));
  };

  const handleSide = (next: TradeSide) => {
    if (next === side || locked) return;
    setPctSelected(null);
    props.onTouch();
    props.onSideChange(next);
  };

  const handleCounter = (picked: TokenInfo) => {
    setPctSelected(null);
    props.onTouch();
    props.onCounterPick(picked);
  };

  const counterPicker = (compact: boolean) => (
    <TokenPickerDialog
      label={side === "buy" ? "Pay with" : "Receive"}
      value={counterToken}
      options={props.counterOptions}
      balances={balances}
      marketByMint={marketByMint}
      disabled={locked}
      compact={compact}
      onPick={handleCounter}
    />
  );

  return (
    <aside
      className={styles["buybox"]}
      aria-labelledby="buybox-heading"
      onPointerDown={props.onTouch}
    >
      <div className={styles["head"]}>
        <h2 id="buybox-heading" className={styles["title"]}>
          Spot
        </h2>
        <button
          type="button"
          className={styles["infoBtn"]}
          aria-label={`About spot swaps for ${token.symbol}`}
          aria-describedby="buybox-spot-tip"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          <span id="buybox-spot-tip" role="tooltip" className={styles["infoTip"]}>
            Spot: buy or sell {token.symbol} directly across Solana liquidity providers with
            on-chain minimum output protection and no standing token approvals.
          </span>
        </button>
      </div>

      <fieldset className={cx(styles["segSide"], side === "sell" && styles["segSideSell"])}>
        <legend className={styles["srOnly"]}>Order side</legend>
        <button
          type="button"
          className={styles["segBuy"]}
          aria-pressed={side === "buy"}
          disabled={locked}
          onClick={() => handleSide("buy")}
        >
          Buy
        </button>
        <button
          type="button"
          className={styles["segSell"]}
          aria-pressed={side === "sell"}
          disabled={locked}
          onClick={() => handleSide("sell")}
        >
          Sell
        </button>
      </fieldset>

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
              value={inputs.amount}
              decimals={payToken.decimals}
              disabled={locked}
              onChange={(next) => {
                setPctSelected(null);
                props.onTouch();
                props.onAmountChange(next);
              }}
            />
          </div>
          <div className={styles["amountSide"]}>
            {side === "buy" ? (
              counterPicker(false)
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

      <BuyBoxDetails
        side={side}
        sellToken={inputs.sell ?? payToken}
        buyToken={inputs.buy ?? getToken}
        offer={offer}
        rankedBy={props.rankedBy}
        loading={props.loading}
        locked={locked}
        slippageBps={inputs.slippageBps}
        meta={props.meta}
        receivePicker={counterPicker(true)}
        onSlippageChange={(bps) => {
          props.onTouch();
          props.onSlippageChange(bps);
        }}
      />

      {offer !== null && props.quoteKey !== null ? (
        <RiskTick
          offer={offer}
          quoteKey={props.quoteKey}
          tick={props.tick}
          disabled={locked}
          onChange={props.onTickChange}
        />
      ) : null}

      <SwapButton state={props.cta} onAction={props.onAction} />

      {props.pickerOpen ? (
        <WalletPicker
          wallets={props.wallets}
          connecting={props.walletConnecting}
          error={props.walletError}
          onPick={props.onWalletPick}
          onCancel={props.onWalletCancel}
        />
      ) : null}
    </aside>
  );
}
