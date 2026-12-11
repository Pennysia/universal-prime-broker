"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import { BuyBox } from "./BuyBox";
import { MultiRangeChart } from "./depth/MultiRangeChart";
import { TokenDepthCard } from "./depth/TokenDepthCard";
import { TokenHoldersCard } from "./depth/TokenHoldersCard";
import { TokenPoolsTable } from "./depth/TokenPoolsTable";
import { TokenTradesTable } from "./depth/TokenTradesTable";
import { TokenUtilityBar } from "./depth/TokenUtilityBar";
import { ProductTabs } from "./ProductTabs";
import { TokenBreadcrumbBar, TokenIdentityHeader } from "./TokenHeader";
import { TokenAboutPanel, TokenSafetyPanel } from "./TokenInfoPanels";
import { TokenOffersPanel } from "./TokenOffersPanel";
import styles from "./TokenProduct.module.css";
import { TokenRail } from "./TokenRail";
import { useTokenProductState } from "./useTokenProductState";

export interface TokenProductProps {
  readonly token: TokenInfo;
}

function focusTradePanel(): void {
  const panel = document.getElementById("trade-panel");
  if (!panel) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  panel.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

/**
 * Pennysia's two-column token product frame: breadcrumb bar, live market header, interactive
 * multi-range chart, unified product/intelligence tabs, sticky BuyBox, and reviewed-token rail.
 */
export function TokenProduct({ token }: TokenProductProps) {
  const vm = useTokenProductState(token);
  const { store, runner, wallet, walletStore, wallets, activeCounter, side } = vm;

  return (
    <div className={styles["shell"]}>
      <div className={styles["product"]}>
        <div className={styles["crumbsArea"]}>
          <TokenBreadcrumbBar
            token={token}
            bookmarked={vm.bookmarks.has(token.mint)}
            onToggleBookmark={() => vm.bookmarks.toggle(token.mint)}
          />
        </div>

        <div className={styles["headArea"]}>
          <TokenIdentityHeader token={token} market={vm.tokenMarket} />
        </div>

        <div className={styles["utilityArea"]}>
          <TokenUtilityBar
            mint={token.mint}
            symbol={token.symbol}
            referencePool={token.referencePool}
            currentPriceUsd={vm.tokenMarket?.priceUsd ?? null}
            onBuy={() => {
              store.setInputs({ sell: activeCounter, buy: token, amount: "" });
              focusTradePanel();
            }}
            onSell={() => {
              store.setInputs({ sell: token, buy: activeCounter, amount: "" });
              focusTradePanel();
            }}
          />
        </div>

        <div className={styles["chartArea"]}>
          <MultiRangeChart
            mint={token.mint}
            symbol={token.symbol}
            currentPriceUsd={vm.tokenMarket?.priceUsd ?? null}
          />
        </div>

        <div className={styles["tabsArea"]}>
          <ProductTabs
            offerCount={vm.book?.offers.length ?? 0}
            offers={
              <TokenOffersPanel
                bootError={vm.bootError}
                bootErrorPrefix={vm.bootErrorPrefix}
                onRetryBoot={vm.retryBoot}
                recoveredOrderId={vm.recoveredOrderId}
                onDismissRecovered={vm.dismissRecovered}
                event={vm.event}
                startedMarketOut={vm.startedMarketOut}
                onRebuild={() => {
                  runner.dismiss();
                  vm.rebuild();
                }}
                onDismissOrder={() => runner.dismiss()}
                book={vm.book}
                tokens={vm.lookup}
                selectedOfferId={vm.offer?.id ?? null}
                expandedOfferId={vm.expandedOfferId}
                locked={vm.locked}
                loading={vm.state.loading}
                quoteError={vm.quoteError}
                attribution={vm.meta?.attribution ?? null}
                onSelectOffer={(id) => {
                  store.touch();
                  store.select(id);
                }}
                onToggleOffer={(id) => {
                  store.touch();
                  vm.setExpandedOfferId((open) => (open === id ? null : id));
                }}
              />
            }
            markets={<TokenPoolsTable mint={token.mint} symbol={token.symbol} />}
            trades={<TokenTradesTable mint={token.mint} symbol={token.symbol} />}
            holders={<TokenHoldersCard mint={token.mint} symbol={token.symbol} />}
            depth={
              <TokenDepthCard mint={token.mint} symbol={token.symbol} decimals={token.decimals} />
            }
            about={<TokenAboutPanel token={token} />}
            safety={<TokenSafetyPanel token={token} />}
          />
        </div>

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
            onSideChange={(next) =>
              store.setInputs(
                next === "sell"
                  ? { sell: token, buy: activeCounter, amount: "" }
                  : { sell: activeCounter, buy: token, amount: "" },
              )
            }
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
            onWalletPick={(name) => {
              const target = wallets.find((w) => w.name === name);
              if (target !== undefined) void walletStore.connect(target);
            }}
            onWalletCancel={() => walletStore.cancelConnect()}
            onTouch={() => store.touch()}
          />

          <p className={styles["tradeTerms"]}>
            Wallets sign exact transaction bytes · No standing approvals
          </p>

          <TokenRail
            tokens={vm.allTokens}
            currentMint={token.mint}
            marketByMint={vm.marketByMint}
          />
        </div>
      </div>
    </div>
  );
}
