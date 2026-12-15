"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import Link from "next/link";
import { useState } from "react";
import errorStyles from "../../app/error.module.css";
import { orderPath } from "../../lib/trade/order-page";
import { cx } from "../../lib/ui/cx";
import { errorCopy } from "../../lib/ui/errors";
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
import { SecurityBountyCard } from "./SecurityBountyCard";
import { TokenBreadcrumb } from "./TokenBreadcrumb";
import { TokenSafetyStack } from "./TokenGtScoreCard";
import { TokenHeader } from "./TokenHeader";
import { TokenAboutPanel, TokenSafetyPanel } from "./TokenInfoPanels";
import { TokenOffersPanel } from "./TokenOffersPanel";
import { TokenomicsPanel } from "./TokenomicsPanel";
import styles from "./TokenProduct.module.css";
import { TokenRail } from "./TokenRail";
import { TokenSentimentCard } from "./TokenSentimentCard";
import { TopHoldersPanel } from "./TopHoldersPanel";
import { usePerpTrade } from "./usePerpTrade";
import { useTokenProductState } from "./useTokenProductState";

export interface TokenProductProps {
  readonly token: TokenInfo;
  readonly initialProfile?: TokenProfileData | null;
}

function focusTradePanel(): void {
  const panel = document.getElementById("trade-panel");
  if (!panel) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  panel.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

/** Unified Spot & Perp token terminal: header+chart (+ split orderbook), offers, tabs, BuyBox, rail. */
export function TokenProduct({ token, initialProfile = null }: TokenProductProps) {
  const vm = useTokenProductState(token, initialProfile);
  const { store, runner, wallet, walletStore, wallets, activeCounter, side, liveProfile } = vm;
  const perp = usePerpTrade(token.symbol, side, wallet.address, vm.signer);
  const [orderbookOpen, setOrderbookOpen] = useState(false);
  const isPerp = perp.leverage > LEVERAGE_MIN;
  const tier = liveProfile?.tier ?? "reviewed";
  const resolvedMarket = vm.tokenMarket ?? marketFromProfile(liveProfile);
  const orderProgress =
    vm.event !== null ? (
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
      {vm.event?.phase === "done" && vm.event.order.receipt !== null ? (
        <Receipt row={vm.event.order.receipt.row} bookMarketOut={vm.startedMarketOut} />
      ) : null}
      {vm.event === null ? (
        <p className={styles["ordersEmpty"]}>
          No active {token.symbol} order in this session.{" "}
          <Link href="/portfolio" className={styles["ordersLink"]}>
            View order history &amp; positions →
          </Link>
        </p>
      ) : null}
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
              mint={token.mint}
              symbol={token.symbol}
              currentPriceUsd={resolvedMarket?.priceUsd ?? null}
              orderbookOpen={orderbookOpen}
              onToggleOrderbook={() => setOrderbookOpen((prev) => !prev)}
            />
          </section>
          <TokenOrderbook mint={token.mint} symbol={token.symbol} open={orderbookOpen} />
        </div>

        <div className={styles["offersArea"]}>
          {vm.bootError !== null ? (
            <div className={errorStyles["retryRow"]} role="alert">
              <p className={styles["error"]}>
                {vm.bootErrorPrefix}
                {errorCopy(vm.bootError, "read").line}
              </p>
              <button type="button" className={errorStyles["secondary"]} onClick={vm.retryBoot}>
                Retry
              </button>
            </div>
          ) : null}

          {vm.event === null && vm.recoveredOrderId !== null ? (
            <div className={errorStyles["retryRow"]} role="status">
              <p className={errorStyles["message"]}>
                An order was still in progress before this page reloaded.
              </p>
              <div className={errorStyles["actions"]}>
                <Link
                  href={orderPath(vm.recoveredOrderId)}
                  className={errorStyles["primary"]}
                  onClick={vm.dismissRecovered}
                >
                  Check order
                </Link>
                <button
                  type="button"
                  className={errorStyles["secondary"]}
                  onClick={vm.dismissRecovered}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ) : null}

          {orderProgress}

          {vm.event?.phase === "done" && vm.event.order.receipt !== null ? (
            <Receipt row={vm.event.order.receipt.row} bookMarketOut={vm.startedMarketOut} />
          ) : null}

          <TokenOffersPanel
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
            perp={{
              previews: perp.previews,
              refusals: perp.refusals,
              markets: perp.markets,
              loading: perp.loading,
              error: perp.error,
              selectedVenue: perp.selectedVenue,
              onSelectVenue: perp.setSelectedVenue,
              onRefresh: perp.refreshPreview,
            }}
          />
        </div>
        <div className={styles["tabsArea"]}>
          <ProductTabs
            about={
              <TokenAboutPanel
                token={token}
                market={resolvedMarket}
                allTokens={vm.allTokens}
                marketByMint={vm.marketByMint}
                profile={liveProfile}
                sentiment={<TokenSentimentCard token={token} initialProfile={liveProfile} />}
                depth={
                  <TokenDepthCard
                    mint={token.mint}
                    symbol={token.symbol}
                    decimals={token.decimals}
                  />
                }
              />
            }
            tokenomics={<TokenomicsPanel {...tokenMeta} />}
            safety={<TokenSafetyPanel token={token} tier={tier} />}
            safetyExtra={
              <>
                <SecurityBountyCard {...tokenMeta} />
                <TokenSafetyStack mint={token.mint} symbol={token.symbol} />
              </>
            }
            holders={<TopHoldersPanel symbol={token.symbol} />}
            financials={<FinancialsPanel {...tokenMeta} />}
            pools={<TokenPoolsTable mint={token.mint} symbol={token.symbol} />}
            trades={<TokenTradesTable mint={token.mint} symbol={token.symbol} />}
            orders={myOrdersPanel}
          />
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
