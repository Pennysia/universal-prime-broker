"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import { enrichTokens, formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import type { WalletState } from "../../lib/wallet/store";
import { useWallet } from "../../lib/wallet/WalletProvider";
import { DepositModal } from "../account/DepositModal";
import { PortfolioOrdersTable } from "../account/PortfolioOrdersTable";
import { WithdrawModal } from "../account/WithdrawModal";
import { HoldingsPanel, WatchlistTabPanel } from "./PortfolioPanels";
import { PortfolioSide } from "./PortfolioSide";
import styles from "./pages.module.css";
import { buildPortfolioSummary } from "./portfolio-math";
import { type PortfolioTab, parsePortfolioTab } from "./query-params";

export { type PortfolioTab, parsePortfolioTab };

export interface PortfolioViewProps {
  readonly initialTab?: PortfolioTab;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialBalances?: WalletBalances;
  readonly initialBookmarks?: ReadonlySet<string>;
  readonly walletOverride?: WalletState;
}

export function PortfolioView({
  initialTab = "holdings",
  initialMarket,
  initialBalances,
  initialBookmarks,
  walletOverride,
}: PortfolioViewProps) {
  const [tab, setTab] = useState<PortfolioTab>(initialTab);
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const liveWallet = useWallet();
  const wallet = walletOverride ?? liveWallet;
  const connectedAddress = wallet.status === "connected" ? wallet.address : null;

  const market = useResource("market", (api, signal) => api.market({ signal }));
  const balances = useResource(
    connectedAddress !== null && initialBalances === undefined
      ? `balances:${connectedAddress}`
      : null,
    (api, signal) => {
      if (connectedAddress === null) return Promise.reject(new Error("disconnected"));
      return api.balances(connectedAddress, { signal });
    },
  );

  const liveBookmarks = useBookmarks();
  const bookmarkIds = initialBookmarks ?? liveBookmarks.ids;

  const marketRows = market.data?.tokens ?? initialMarket;
  const enriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);

  const savedTokens = useMemo(
    () => enriched.filter((token) => bookmarkIds.has(token.mint)),
    [enriched, bookmarkIds],
  );

  const activeBalances = initialBalances ?? balances.data;
  const summary = useMemo(
    () => (activeBalances ? buildPortfolioSummary(activeBalances, enriched) : null),
    [activeBalances, enriched],
  );

  const switchTab = (next: PortfolioTab) => {
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "holdings") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url);
    }
  };

  const handleCopyAddress = () => {
    if (connectedAddress === null || typeof navigator === "undefined") return;
    void navigator.clipboard?.writeText(connectedAddress).then(
      () => setCopied(true),
      () => undefined,
    );
  };

  return (
    <article className={styles["pfProduct"]}>
      <header className={styles["pfHead"]}>
        <div className={styles["headerText"]}>
          <h1>Portfolio</h1>
          {connectedAddress !== null ? (
            <p className={styles["pfAddress"]}>
              <span className={styles["mono"]}>{shortAddress(connectedAddress)}</span>
              <button type="button" className={styles["pfCopyBtn"]} onClick={handleCopyAddress}>
                {copied ? "Copied" : "Copy"}
              </button>
            </p>
          ) : (
            <p className={styles["lede"]}>Your reviewed Solana holdings and local watchlist.</p>
          )}
        </div>
      </header>

      {connectedAddress !== null ? (
        <section className={styles["pfSummaryArea"]} aria-label="Portfolio summary">
          <div className={styles["pfTotalBlock"]}>
            <span className={styles["pfTotalLabel"]}>Total reviewed value</span>
            <p className={styles["pfTotalValue"]}>
              {summary === null ? "—" : formatUsd(summary.totalReviewedUsd)}
            </p>
          </div>
          <dl className={styles["stats3"]}>
            <div className={styles["stat"]}>
              <dt>Cash (USDC)</dt>
              <dd className={styles["statValue"]}>
                {summary === null ? "—" : summary.cashUsdcText}
              </dd>
              <dd className={styles["statNote"]}>Available for spot swaps</dd>
            </div>
            <div className={styles["stat"]}>
              <dt>SOL balance</dt>
              <dd className={styles["statValue"]}>
                {summary === null ? "—" : summary.solBalanceText}
              </dd>
              <dd className={styles["statNote"]}>Native + wrapped SOL</dd>
            </div>
            <div className={styles["stat"]}>
              <dt>Holdings</dt>
              <dd className={styles["statValue"]}>
                {summary === null ? "—" : String(summary.holdings.length)}
              </dd>
              <dd className={styles["statNote"]}>Non-zero reviewed tokens</dd>
            </div>
          </dl>
        </section>
      ) : null}

      <PortfolioSide
        connectedAddress={connectedAddress}
        summary={summary}
        watchlistCount={savedTokens.length}
        onDeposit={() => setDepositOpen(true)}
        onWithdraw={() => setWithdrawOpen(true)}
      />

      <div className={styles["pfTabsArea"]}>
        <div className={styles["tabs"]} role="tablist" aria-label="Portfolio sections">
          <button
            type="button"
            id="portfolio-tab-holdings"
            role="tab"
            aria-selected={tab === "holdings"}
            aria-controls="portfolio-panel-holdings"
            className={cx(styles["tab"], tab === "holdings" && styles["tabActive"])}
            onClick={() => switchTab("holdings")}
          >
            Holdings
            {summary !== null ? (
              <span className={styles["tabCount"]}>{summary.holdings.length}</span>
            ) : null}
          </button>
          <button
            type="button"
            id="portfolio-tab-watchlist"
            role="tab"
            aria-selected={tab === "watchlist"}
            aria-controls="portfolio-panel-watchlist"
            className={cx(styles["tab"], tab === "watchlist" && styles["tabActive"])}
            onClick={() => switchTab("watchlist")}
          >
            Watchlist
            <span className={styles["tabCount"]}>{savedTokens.length}</span>
          </button>
        </div>

        {tab === "holdings" ? (
          <div className={styles["pfTabStack"]}>
            <HoldingsPanel
              connected={connectedAddress !== null}
              summary={summary}
              loadError={balances.status === "error"}
            />
            {connectedAddress !== null ? <PortfolioOrdersTable wallet={connectedAddress} /> : null}
          </div>
        ) : (
          <WatchlistTabPanel
            savedTokens={savedTokens}
            onToggle={(mint) => liveBookmarks.toggle(mint)}
          />
        )}
      </div>

      {connectedAddress !== null ? (
        <>
          <DepositModal
            open={depositOpen}
            address={connectedAddress}
            onClose={() => setDepositOpen(false)}
          />
          <WithdrawModal open={withdrawOpen} onClose={() => setWithdrawOpen(false)} />
        </>
      ) : null}
    </article>
  );
}
