"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import type { MetaView } from "@upb/core/contract/meta";
import type { ExecutionMode } from "@upb/core/contract/order";
import type { TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import type { RankedBy } from "@upb/core/rank";
import { type ReactNode, useState } from "react";
import type { TokenMarketData } from "../../lib/market/catalog";
import type { CtaAction, CtaState, RiskTick as Tick } from "../../lib/trade/cta";
import type { TradeInputs } from "../../lib/trade/store";
import { RiskTick } from "../trade/RiskTick";
import { SwapButton } from "../trade/SwapButton";
import { BuyBoxDetails } from "./BuyBoxDetails";
import { BuyBoxDriftBanner, type useBuyBoxLive } from "./BuyBoxLiveBanner";
import { LowSolGuardBanner } from "./LowSolGuardBanner";
import { SpotAdvancedPanel, type SpotTradeMode } from "./SpotAdvancedPanel";
import { SpotAmountWell } from "./SpotAmountWell";
import { SpotModeBar } from "./SpotModeBar";

export interface BuyBoxSpotSectionProps {
  readonly token: TokenInfo;
  readonly counterToken: TokenInfo;
  readonly side: "buy" | "sell";
  readonly inputs: TradeInputs;
  readonly offer: Offer | null;
  readonly rankedBy: RankedBy;
  readonly loading: boolean;
  readonly locked: boolean;
  readonly levOpen: boolean;
  readonly quoteKey: string | null;
  readonly meta: MetaView | null;
  readonly balances: WalletBalances | null;
  readonly connected: boolean;
  readonly activeMarket: ReadonlyMap<string, TokenMarketData>;
  readonly drift: ReturnType<typeof useBuyBoxLive>["drift"];
  readonly tick: Tick | null;
  readonly cta: CtaState;
  readonly executionMode: ExecutionMode | undefined;
  readonly counterPicker: (compact: boolean) => ReactNode;
  readonly onAmountChange: (amount: string) => void;
  readonly onSlippageChange: (bps: number) => void;
  readonly onExecutionModeChange: ((mode: ExecutionMode) => void) | undefined;
  readonly onTickChange: (tick: Tick | null) => void;
  readonly onAction: (action: CtaAction) => void;
  readonly onConnect: () => void;
  readonly onDriftRefresh: () => void;
  readonly onTouch: () => void;
}

/** Spot (1x) section of BuyBox supporting Instant Swap, Limit Order (Trigger), and Smart Fill. */
export function BuyBoxSpotSection(props: BuyBoxSpotSectionProps) {
  const [spotMode, setSpotMode] = useState<SpotTradeMode>("swap");
  const { token, counterToken, side, inputs, offer, locked, balances, connected, activeMarket } =
    props;
  const payToken = side === "buy" ? counterToken : token;
  const getToken = side === "buy" ? token : counterToken;

  return (
    <>
      {!props.levOpen ? (
        <>
          <SpotModeBar mode={spotMode} offer={offer} locked={locked} onChange={setSpotMode} />
          <SpotAmountWell
            side={side}
            payToken={payToken}
            amount={inputs.amount}
            locked={locked}
            connected={connected}
            balances={balances}
            marketByMint={activeMarket}
            counterPicker={props.counterPicker(false)}
            onAmountChange={props.onAmountChange}
            onTouch={props.onTouch}
          />
        </>
      ) : null}

      {spotMode !== "swap" ? (
        !props.levOpen ? (
          <>
            <LowSolGuardBanner connected={connected} balances={balances} />
            <SpotAdvancedPanel
              mode={spotMode}
              side={side}
              baseToken={token}
              sellToken={inputs.sell ?? payToken}
              buyToken={inputs.buy ?? getToken}
              amountText={inputs.amount}
              slippageBps={inputs.slippageBps}
              executionMode={props.executionMode ?? "standard"}
              basePriceUsd={activeMarket.get(token.mint)?.priceUsd ?? null}
              counterPriceUsd={activeMarket.get(counterToken.mint)?.priceUsd ?? null}
              connected={connected}
              onConnect={props.onConnect}
            />
          </>
        ) : null
      ) : (
        <>
          {props.drift !== null ? (
            <BuyBoxDriftBanner
              drift={props.drift}
              disabled={locked}
              loading={props.loading}
              onRefresh={props.onDriftRefresh}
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
            receivePicker={props.counterPicker(true)}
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

          <LowSolGuardBanner connected={connected} balances={balances} />

          <SwapButton state={props.cta} onAction={props.onAction} />
        </>
      )}
    </>
  );
}
