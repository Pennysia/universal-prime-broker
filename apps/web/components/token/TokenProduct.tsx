"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import Link from "next/link";
import { useState } from "react";
import { rankedOffers } from "../../lib/trade/offers";
import { cx } from "../../lib/ui/cx";
import { OrderProgress } from "../trade/OrderProgress";
import { Receipt } from "../trade/Receipt";
import { BuyBox } from "./BuyBox";
import { MultiRangeChart } from "./depth/MultiRangeChart";
import { TokenDepthCard } from "./depth/TokenDepthCard";
import { TokenOrderbook } from "./depth/TokenOrderbook";
import { TokenPoolsTable } from "./depth/TokenPoolsTable";
import { TokenTradesTable } from "./depth/TokenTradesTable";
import { MobileBuyBar } from "./depth/TokenUtilityBar";
import { FinancialsPanel } from "./FinancialsPanel";
import { LEVERAGE_MIN } from "./LeverageControl";
import { ProductTabs } from "./ProductTabs";
import { marketFromProfile, type TokenProfileData } from "./profile-types";
import { parsePositiveDecimal } from "./provider-groups";
import { SecurityBountyCard } from "./SecurityBountyCard";
import { TokenBreadcrumb } from "./TokenBreadcrumb";
import { TokenCexDepthCard } from "./TokenCexDepthCard";
import { TokenSafetyStack } from "./TokenGtScoreCard";
import { TokenHeader } from "./TokenHeader";
import { TokenAboutPanel, TokenSafetyPanel } from "./TokenInfoPanels";
import { TokenLpRadar } from "./TokenLpRadar";
import { TokenOffersPanel } from "./TokenOffersPanel";
import { TokenomicsPanel } from "./TokenomicsPanel";
import styles from "./TokenProduct.module.css";
import { TokenProductNotices } from "./TokenProductNotices";
import { TokenRail } from "./TokenRail";
import { TokenSentimentCard } from "./TokenSentimentCard";
import { TokenTreasuriesCard } from "./TokenTreasuriesCard";
import { TopHoldersPanel } from "./TopHoldersPanel";
import { usePerpTrade } from "./usePerpTrade";
import { useTokenProductState } from "./useTokenProductState";

export interface TokenProductProps {
  readonly token: TokenInfo;
  readonly initialProfile?: TokenProfileData | null;
}

function focusTradePanel(): void {
  const panel = document.getElementById("trade-panel");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  panel?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

/** Unified Spot & Perp token terminal: header+chart (+ split orderbook), offers, tabs, BuyBox, rail. */
export function TokenProduct({ token, initialProfile = null }: TokenProductProps) {
  const vm = useTokenProductState(token, initialProfile);
  const { store, runner, wallet, walletStore, wallets, activeCounter, side, liveProfile } = vm;
  const perp = usePerpTrade(token.symbol, side, wallet.address, vm.signer);
  const [orderbookOpen, setOrderbookOpen] = useState(false);
  const isPerp = perp.leverage > LEVERAGE_MIN;
  const spotOffersCount = vm.book !== null ? rankedOffers(vm.book).rows.length : 0;
  const offersCount = isPerp ? perp.previews.length : spotOffersCount;
  const offersEnabled = isPerp
    ? Boolean(
        parsePositiveDecimal(perp.collateralUsd) ||
          perp.previews.length ||
          perp.loading ||
          perp.error,
      )
    : Boolean(
        parsePositiveDecimal(vm.state.inputs.amount) ||
          vm.state.key ||
          vm.book ||
          vm.state.loading ||
          vm.quoteError,
      );
  const hasTopNotices = vm.bootError !== null || vm.recoveredOrderId !== null || vm.event !== null;
  const offersPanel = (
    <TokenOffersPanel
      embedded
      mode={isPerp ? "perp" : "spot"}
      symbol={token.symbol}
      book={vm.book}
      tokens={vm.lookup}
      selectedOfferId={vm.offer?.id ?? null}
      expandedOfferId={vm.expandedOfferId}
      locked={vm.locked}
      loading={vm.state.loading}
      quoteError={vm.quoteError}
      attribution={vm.meta?.attribution ?? null}
      onRefresh={() => {
        store.touch();
        vm.refreshQuotes();
      }}
      onSelectOffer={(id) => {
        store.touch();
        store.select(id);
      }}
      onToggleOffer={(id) => {
        store.touch();
        vm.setExpandedOfferId((o) => (o === id ? null : id));
      }}
      perp={{ ...perp, onSelectVenue: perp.setSelectedVenue, onRefresh: perp.refreshPreview }}
    />
  );
  const tier = liveProfile?.tier ?? "reviewed";
  const resolvedMarket = vm.tokenMarket ?? marketFromProfile(liveProfile);
  const livePriceUsd = resolvedMarket?.priceUsd ?? null;
  const baseProps = { mint: token.mint, symbol: token.symbol };
  const orderProgress = vm.event ? (
    <OrderProgress
      event={vm.event}
      tokens={vm.lookup}
      onConfirm={() => runner.confirmSign()}
      onRebuild={() => {
        runner.dismiss();
        vm.rebuild();
      }}
      onDismiss={() => runner.dismiss()}
    />
  ) : null;
  const tokenMeta = { tokenKey: token.mint, symbol: token.symbol, name: token.name };
  const myOrdersPanel = (
    <div className={styles["ordersPanel"]}>
      {orderProgress}
      {vm.event?.phase === "done" && vm.event.order.receipt && (
        <Receipt row={vm.event.order.receipt.row} bookMarketOut={vm.startedMarketOut} />
      )}
      {!vm.event && (
        <p className={styles["ordersEmpty"]}>
          No active {token.symbol} order in this session.{" "}
          <Link href="/portfolio" className={styles["ordersLink"]}>
            View order history &amp; positions →
          </Link>
        </p>
      )}
    </div>
  );

  const setSideInputs = (next: "buy" | "sell", scroll = false) => {
    store.setInputs(
      next === "buy"
        ? { sell: activeCounter, buy: token, amount: "" }
        : { sell: token, buy: activeCounter, amount: "" },
    );
    if (scroll) focusTradePanel();
  };
  const handlePickLevel = (pickedSide: "buy" | "sell", price: number, size: number) => {
    setSideInputs(pickedSide);
    const margin = (price * size) / Math.max(perp.leverage, 1);
    if (isPerp && Number.isFinite(margin) && margin > 0) {
      perp.setCollateralUsd(String(Math.round(margin * 100) / 100));
    }
  };

  return (
    <div className={styles["shell"]}>
      <TokenBreadcrumb symbol={token.symbol} name={token.name} />
      <div className={styles["product"]}>
        <div className={cx(styles["topRow"], orderbookOpen && styles["topRowOpen"])}>
          <section className={styles["topCard"]} aria-label={`${token.name} market overview`}>
            <TokenHeader
              token={token}
              market={resolvedMarket}
              tier={tier}
              bookmarked={vm.bookmarks.has(token.mint)}
              onToggleBookmark={() => vm.bookmarks.toggle(token.mint)}
            />
            <MultiRangeChart
              key={token.mint}
              {...baseProps}
              defaultRange="1D"
              currentPriceUsd={livePriceUsd}
              orderbookOpen={orderbookOpen}
              onToggleOrderbook={() => setOrderbookOpen((prev) => !prev)}
            />
          </section>
          <TokenOrderbook {...baseProps} open={orderbookOpen} onPickLevel={handlePickLevel} />
        </div>

        <div className={styles["tabsCol"]}>
          {hasTopNotices ? (
            <>
              <TokenProductNotices
                bootError={vm.bootError}
                bootErrorPrefix={vm.bootErrorPrefix}
                onRetryBoot={vm.retryBoot}
                hasActiveEvent={vm.event !== null}
                recoveredOrderId={vm.recoveredOrderId}
                onDismissRecovered={vm.dismissRecovered}
              />
              {orderProgress}
              {vm.event?.phase === "done" && vm.event.order.receipt !== null ? (
                <Receipt row={vm.event.order.receipt.row} bookMarketOut={vm.startedMarketOut} />
              ) : null}
            </>
          ) : null}
          <div className={styles["tabsArea"]}>
            <ProductTabs
              offers={offersPanel}
              offersEnabled={offersEnabled}
              offersCount={offersCount}
              about={
                <TokenAboutPanel
                  token={token}
                  market={resolvedMarket}
                  allTokens={vm.allTokens}
                  marketByMint={vm.marketByMint}
                  profile={liveProfile}
                  sentiment={<TokenSentimentCard token={token} initialProfile={liveProfile} />}
                  depth={
                    <>
                      <TokenDepthCard {...baseProps} decimals={token.decimals} />
                      <TokenCexDepthCard {...baseProps} coinKey={token.coingeckoId ?? token.mint} />
                      <TokenTreasuriesCard symbol={token.symbol} coingeckoId={token.coingeckoId} />
                    </>
                  }
                />
              }
              tokenomics={<TokenomicsPanel {...tokenMeta} />}
              safety={<TokenSafetyPanel token={token} tier={tier} />}
              safetyExtra={
                <>
                  <SecurityBountyCard {...tokenMeta} />
                  <TokenSafetyStack {...baseProps} />
                  <TokenLpRadar {...baseProps} />
                </>
              }
              holders={<TopHoldersPanel {...baseProps} currentPriceUsd={livePriceUsd} />}
              financials={<FinancialsPanel {...tokenMeta} />}
              pools={<TokenPoolsTable {...baseProps} />}
              trades={<TokenTradesTable {...baseProps} />}
              orders={myOrdersPanel}
            />
          </div>
        </div>

        <p className={styles["notice"]}>
          Non-custodial quotes aggregated from independent Solana liquidity venues. Not financial
          advice — review the on-chain minimum output before signing.
        </p>

        <div className={styles["rightCol"]} id="trade-panel">
          <BuyBox
            token={token}
            counterToken={activeCounter}
            counterOptions={vm.counterOptions}
            side={side}
            inputs={vm.state.inputs}
            offer={vm.offer}
            rankedBy={vm.rankedBy}
            loading={vm.state.loading}
            locked={vm.locked}
            quoteKey={vm.state.key}
            meta={vm.meta}
            balances={vm.walletBalances}
            connected={wallet.status === "connected"}
            marketByMint={vm.marketByMint}
            tick={vm.tick}
            cta={vm.cta}
            pickerOpen={vm.picker}
            wallets={wallets}
            walletConnecting={wallet.status === "connecting" ? wallet.name : null}
            walletError={wallet.error}
            perp={perp}
            onRefreshQuote={vm.refreshQuotes}
            onSideChange={(next) => setSideInputs(next)}
            onCounterPick={(picked) => {
              vm.setPreferredCounterMint(picked.mint);
              store.setInputs(
                side === "buy"
                  ? { sell: picked, buy: token, amount: "" }
                  : { sell: token, buy: picked },
              );
            }}
            onAmountChange={(amount) => store.setInputs({ amount })}
            onSlippageChange={(slippageBps) => store.setInputs({ slippageBps })}
            onTickChange={vm.setTick}
            onAction={vm.onAction}
            onConnect={vm.openSignIn}
            onWalletPick={(name) => {
              const target = wallets.find((w) => w.name === name);
              if (target !== undefined) void walletStore.connect(target);
            }}
            onWalletCancel={() => walletStore.cancelConnect()}
            onTouch={() => store.touch()}
          />
          <TokenRail
            tokens={vm.allTokens}
            currentMint={token.mint}
            marketByMint={vm.marketByMint}
          />
        </div>
      </div>
      <MobileBuyBar
        symbol={token.symbol}
        priceUsd={resolvedMarket?.priceUsd ?? null}
        onBuy={() => setSideInputs("buy", true)}
        onSell={() => setSideInputs("sell", true)}
      />
    </div>
  );
}
