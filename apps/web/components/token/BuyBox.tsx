"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import type { MetaView } from "@upb/core/contract/meta";
import type { ExecutionMode } from "@upb/core/contract/order";
import type { TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import type { RankedBy } from "@upb/core/rank";
import { useId, useRef, useState } from "react";
import type { TokenMarketData } from "../../lib/market/catalog";
import type { LivePriceStreamSnapshot } from "../../lib/market/useLivePriceStream";
import type { CtaAction, CtaState, RiskTick as Tick } from "../../lib/trade/cta";
import type { TradeInputs } from "../../lib/trade/store";
import { cx } from "../../lib/ui/cx";
import type { WalletErrorCode } from "../../lib/wallet/store";
import { RiskTick } from "../trade/RiskTick";
import { SwapButton } from "../trade/SwapButton";
import { type PickerWallet, WalletPicker } from "../wallet/WalletPicker";
import styles from "./BuyBox.module.css";
import { BuyBoxDetails } from "./BuyBoxDetails";
import { BuyBoxDriftBanner, BuyBoxHead, useBuyBoxLive } from "./BuyBoxLiveBanner";
import { LEVERAGE_MIN, LeverageButton, LeverageScale } from "./LeverageControl";
import { PerpTradeBox } from "./PerpTradeBox";
import { SpotAmountWell } from "./SpotAmountWell";
import { TokenPickerDialog } from "./TokenPickerDialog";
import type { PerpTradeState } from "./usePerpTrade";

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
  readonly perp?: PerpTradeState | undefined;
  readonly executionMode?: ExecutionMode | undefined;
  readonly onExecutionModeChange?: ((mode: ExecutionMode) => void) | undefined;
  readonly liveStreamOverride?: LivePriceStreamSnapshot | null | undefined;
  readonly onRefreshQuote?: (() => void) | undefined;
  readonly onSideChange: (side: TradeSide) => void;
  readonly onCounterPick: (counter: TokenInfo) => void;
  readonly onAmountChange: (amount: string) => void;
  readonly onSlippageChange: (bps: number) => void;
  readonly onTickChange: (tick: Tick | null) => void;
  readonly onAction: (action: CtaAction) => void;
  readonly onConnect?: (() => void) | undefined;
  readonly onWalletPick: (name: string) => void;
  readonly onWalletCancel: () => void;
  readonly onTouch: () => void;
}

/** Unified Spot (1x) & Perpetual (>1x) Trade Card. */
export function BuyBox(props: BuyBoxProps) {
  const {
    token,
    counterToken,
    side,
    inputs,
    offer,
    locked,
    balances,
    connected,
    marketByMint,
    perp,
  } = props;
  const [levOpen, setLevOpen] = useState(false);
  const levBtnRef = useRef<HTMLElement | null>(null);
  const levPanelId = useId();
  const leverage = perp?.leverage ?? LEVERAGE_MIN;
  const maxLeverage = perp?.maxLeverage ?? LEVERAGE_MIN;
  const isSpot = leverage <= LEVERAGE_MIN;
  const payToken = side === "buy" ? counterToken : token;
  const getToken = side === "buy" ? token : counterToken;
  const live = useBuyBoxLive({
    baseMint: token.mint,
    counterMint: counterToken.mint,
    offer: isSpot ? offer : null,
    quoteKey: props.quoteKey,
    slippageBps: inputs.slippageBps,
    marketByMint,
    liveStreamOverride: props.liveStreamOverride,
  });
  const activeMarket = live.effectiveMarketByMint;
  const handleDriftRefresh = () => {
    props.onTouch();
    (props.onRefreshQuote ?? (() => props.onAction("requote")))();
  };

  const selectSide = (next: "buy" | "sell") => {
    if (locked || next === side) return;
    props.onTouch();
    props.onSideChange(next);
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
      onPick={(picked) => {
        props.onTouch();
        props.onCounterPick(picked);
      }}
    />
  );

  return (
    <aside
      className={styles["buybox"]}
      aria-labelledby="buybox-heading"
      onPointerDown={props.onTouch}
    >
      <BuyBoxHead
        isSpot={isSpot}
        leverage={leverage}
        symbol={token.symbol}
        perpSymbol={perp?.perpSymbol ?? token.symbol}
        status={live.stream.status}
        tick={live.baseTick}
        lastErrorReason={live.stream.lastErrorReason}
      />

      <div className={styles["sideRow"]}>
        <fieldset className={cx(styles["segSide"], side === "sell" && styles["segSideSell"])}>
          <legend className={styles["srOnly"]}>Order side</legend>
          <button
            type="button"
            className={styles["segBuy"]}
            aria-pressed={side === "buy"}
            disabled={locked}
            onClick={() => selectSide("buy")}
          >
            Buy/Long
          </button>
          <button
            type="button"
            className={styles["segSell"]}
            aria-pressed={side === "sell"}
            disabled={locked}
            onClick={() => selectSide("sell")}
          >
            Sell/Short
          </button>
        </fieldset>

        <LeverageButton
          value={leverage}
          max={maxLeverage}
          open={levOpen}
          disabled={locked}
          controlsId={levPanelId}
          buttonRef={levBtnRef}
          onToggle={() => setLevOpen((open) => !open)}
          onChange={(next) => perp?.setLeverage(next)}
          onClose={() => setLevOpen(false)}
        />
      </div>

      {levOpen && perp !== undefined ? (
        <LeverageScale
          id={levPanelId}
          value={leverage}
          max={maxLeverage}
          buttonRef={levBtnRef}
          onChange={perp.setLeverage}
          onClose={() => setLevOpen(false)}
        />
      ) : null}

      {isSpot ? (
        <>
          {!levOpen ? (
            <SpotAmountWell
              side={side}
              payToken={payToken}
              amount={inputs.amount}
              locked={locked}
              connected={connected}
              balances={balances}
              marketByMint={activeMarket}
              counterPicker={counterPicker(false)}
              onAmountChange={props.onAmountChange}
              onTouch={props.onTouch}
            />
          ) : null}

          {live.drift !== null ? (
            <BuyBoxDriftBanner
              drift={live.drift}
              disabled={locked}
              loading={props.loading}
              onRefresh={handleDriftRefresh}
            />
          ) : null}

          <BuyBoxDetails
            side={side}
            sellToken={inputs.sell ?? payToken}
            buyToken={inputs.buy ?? getToken}
            offer={offer}
            rankedBy={props.rankedBy}
            loading={props.loading}
            locked={locked}
            slippageBps={inputs.slippageBps}
            executionMode={props.executionMode}
            meta={props.meta}
            receivePicker={counterPicker(true)}
            onSlippageChange={(bps) => {
              props.onTouch();
              props.onSlippageChange(bps);
            }}
            onExecutionModeChange={props.onExecutionModeChange}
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
        </>
      ) : perp !== undefined ? (
        <PerpTradeBox
          symbol={perp.perpSymbol}
          side={side}
          leverage={leverage}
          collateralUsd={perp.collateralUsd}
          hideMarginCard={levOpen}
          previews={perp.previews}
          selectedVenue={perp.selectedVenue}
          guardrails={perp.guardrails}
          loading={perp.loading}
          error={perp.error}
          positions={perp.positions}
          connected={connected}
          execState={perp.execState}
          executionMode={props.executionMode}
          onExecutionModeChange={props.onExecutionModeChange}
          orderType={perp.orderType}
          limitPriceUsd={perp.limitPriceUsd}
          tif={perp.tif}
          takeProfitPriceUsd={perp.takeProfitPriceUsd}
          stopLossPriceUsd={perp.stopLossPriceUsd}
          onOrderTypeChange={perp.setOrderType}
          onLimitPriceChange={perp.setLimitPriceUsd}
          onTifChange={perp.setTif}
          onTakeProfitChange={perp.setTakeProfitPriceUsd}
          onStopLossChange={perp.setStopLossPriceUsd}
          onCollateralChange={perp.setCollateralUsd}
          onSelectVenue={perp.setSelectedVenue}
          onConnect={() => (props.onConnect ? props.onConnect() : props.onAction("connect"))}
          onSubmitOrder={perp.submitOrder}
          onDeposit={perp.depositMargin}
          onWithdraw={perp.withdrawMargin}
          onClosePosition={perp.closePosition}
          onDismissExec={perp.dismissExec}
        />
      ) : null}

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
