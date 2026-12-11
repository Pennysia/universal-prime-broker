"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import type { WalletState } from "../../lib/wallet/store";
import { useWallet } from "../../lib/wallet/WalletProvider";
import { DepositModal } from "../account/DepositModal";
import { PortfolioOrdersTable } from "../account/PortfolioOrdersTable";
import { WithdrawModal } from "../account/WithdrawModal";
import { HoldingsPanel, WatchlistTabPanel } from "./PortfolioPanels";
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

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <h1>Portfolio</h1>
          <p className={styles["lede"]}>
            {connectedAddress !== null ? (
              <>
                Wallet <span className={styles["mono"]}>{shortAddress(connectedAddress)}</span> —
                reviewed Solana balances read directly from RPC.
              </>
            ) : (
              "Your reviewed Solana token holdings and browser watchlist."
            )}
          </p>
        </div>
        {connectedAddress !== null ? (
          <div className={styles["headerActions"]}>
            <button
              type="button"
              className={styles["ghostLink"]}
              onClick={() => setDepositOpen(true)}
            >
              Deposit
            </button>
            <button
              type="button"
              className={styles["ghostLink"]}
              onClick={() => setWithdrawOpen(true)}
            >
              Withdraw
            </button>
            <Link
              href={`/report?wallet=${encodeURIComponent(connectedAddress)}`}
              className={styles["primaryLink"]}
            >
              Run Fill Report →
            </Link>
          </div>
        ) : null}
      </header>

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
        <>
          <HoldingsPanel
            connected={connectedAddress !== null}
            summary={summary}
            loadError={balances.status === "error"}
            watchlistCount={savedTokens.length}
          />
          {connectedAddress !== null ? <PortfolioOrdersTable wallet={connectedAddress} /> : null}
        </>
      ) : (
        <WatchlistTabPanel
          savedTokens={savedTokens}
          onToggle={(mint) => liveBookmarks.toggle(mint)}
        />
      )}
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
