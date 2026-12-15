"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import type { WalletState } from "../../lib/wallet/store";
import { useWallet, useWalletAuth, useWalletStore } from "../../lib/wallet/WalletProvider";
import { DepositModal } from "../account/DepositModal";
import { useDeposit } from "../account/DepositProvider";
import { PortfolioOrdersTable } from "../account/PortfolioOrdersTable";
import { PortfolioPerpsSection } from "../account/PortfolioPerpsSection";
import { loadPerpsAccount, type PerpsAccountWire } from "../account/perps-account-api";
import { WithdrawModal } from "../account/WithdrawModal";
import type { NewsArticleWire } from "../markets/intelligence-types";
import { PortfolioPnlStrip } from "../portfolio/PortfolioPnlStrip";
import { PortfolioRiskRadar } from "../portfolio/PortfolioRiskRadar";
import { usePortfolioIntel } from "../portfolio/use-portfolio-intel";
import { PortfolioBagBrief } from "./PortfolioBagBrief";
import { PortfolioInsights } from "./PortfolioInsights";
import { HoldingsPanel, WatchlistTabPanel } from "./PortfolioPanels";
import { PortfolioSide, UnifiedSummaryStrip } from "./PortfolioSide";
import { PrimeEquityBanner } from "./PrimeEquityBanner";
import { ProfileCredentialsCard } from "./ProfileCredentialsCard";
import styles from "./pages.module.css";
import { fetchPortfolioNews } from "./portfolio-bag-intel";
import { buildPortfolioSummary } from "./portfolio-math";
import { buildPortfolioTabs, type PortfolioTab, parsePortfolioTab } from "./query-params";

export { type PortfolioTab, parsePortfolioTab };

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface PortfolioViewProps {
  readonly initialTab?: PortfolioTab;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialBalances?: WalletBalances;
  readonly initialPerpsAccount?: PerpsAccountWire | null;
  readonly initialNews?: readonly NewsArticleWire[];
  readonly initialBookmarks?: ReadonlySet<string>;
  readonly walletOverride?: WalletState;
  readonly fetchFn?: typeof fetch;
}

export function PortfolioView({
  initialTab = "holdings",
  initialMarket,
  initialBalances,
  initialPerpsAccount,
  initialNews,
  initialBookmarks,
  walletOverride,
  fetchFn = defaultFetch,
}: PortfolioViewProps) {
  const [tab, setTab] = useState<PortfolioTab>(initialTab);
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [perpsAccount, setPerpsAccount] = useState<PerpsAccountWire | null>(
    initialPerpsAccount ?? null,
  );
  const [perpsLoading, setPerpsLoading] = useState(false);
  const [perpsError, setPerpsError] = useState<string | null>(null);
  const [news, setNews] = useState<readonly NewsArticleWire[]>(initialNews ?? []);
  const [refreshKey, setRefreshKey] = useState(0);

  const liveWallet = useWallet();
  const walletAuth = useWalletAuth();
  const walletStore = useWalletStore();
  const wallet = walletOverride ?? liveWallet;
  const connectedAddress = wallet.status === "connected" ? wallet.address : null;
  const intel = usePortfolioIntel(connectedAddress, refreshKey, fetchFn);
  const openDeposit = () =>
    openSharedDeposit !== null ? openSharedDeposit() : setDepositOpen(true);

  const market = useResource("market", (api, signal) => api.market({ signal }));
  const balances = useResource(
    connectedAddress !== null && initialBalances === undefined
      ? `balances:${connectedAddress}:${refreshKey}`
      : null,
    (api, signal) =>
      connectedAddress === null
        ? Promise.reject(new Error("disconnected"))
        : api.balances(connectedAddress, { signal }),
  );

  const fetchPerps = useCallback(
    async (address: string, signal?: AbortSignal) => {
      setPerpsLoading(true);
      setPerpsError(null);
      const result = await loadPerpsAccount(address, fetchFn, signal);
      if (signal?.aborted) return;
      if (result.ok) setPerpsAccount(result.data);
      else if (result.message !== "aborted") setPerpsError(result.message);
      setPerpsLoading(false);
    },
    [fetchFn],
  );

  useEffect(() => {
    if (connectedAddress === null || initialPerpsAccount !== undefined) return;
    const ctrl = new AbortController();
    void fetchPerps(connectedAddress, ctrl.signal);
    return () => ctrl.abort();
  }, [connectedAddress, initialPerpsAccount, fetchPerps]);

  useEffect(() => {
    if (connectedAddress === null || initialNews !== undefined) return;
    const ctrl = new AbortController();
    void fetchPortfolioNews(fetchFn, ctrl.signal).then((items) => {
      if (!ctrl.signal.aborted && items !== null) setNews(items);
    });
    return () => ctrl.abort();
  }, [connectedAddress, initialNews, fetchFn]);

  const refreshUnifiedAccount = useCallback(() => {
    if (connectedAddress === null) return;
    setRefreshKey((k) => k + 1);
    void fetchPerps(connectedAddress);
  }, [connectedAddress, fetchPerps]);

  const liveBookmarks = useBookmarks();
  const openSharedDeposit = useDeposit();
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
  const solChange24hPct = enriched.find((t) => t.symbol === "SOL")?.change24hPct ?? null;
  const perpPositionsCount = perpsAccount !== null ? perpsAccount.positions.length : null;

  const switchTab = (next: PortfolioTab) => {
    setTab(next);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (next === "holdings") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };

  const tabs = buildPortfolioTabs(connectedAddress !== null, {
    holdings: summary?.holdings.length ?? null,
    positions: perpPositionsCount,
    watchlist: savedTokens.length,
  });
  const activeTab: PortfolioTab = tabs.some((t) => t.id === tab) ? tab : "holdings";

  return (
    <article className={styles["pfProduct"]}>
      <header className={styles["pfHead"]}>
        <div className={styles["headerText"]}>
          <h1>Profile</h1>
          <ProfileCredentialsCard
            connectedAddress={connectedAddress}
            walletName={wallet.name}
            auth={walletAuth}
            onDeposit={openDeposit}
            onWithdraw={() => setWithdrawOpen(true)}
            onExportKey={() => void walletAuth.exportKey?.().catch(() => undefined)}
            onSignOut={() => walletStore.disconnect()}
            onSignIn={() => walletAuth.openSignIn?.()}
          />
        </div>
      </header>

      <div className={styles["pfSummaryArea"]}>
        <h2 className={styles["pfSectionHeading"]}>Portfolio</h2>
        {connectedAddress !== null ? (
          <>
            <PrimeEquityBanner
              wallet={connectedAddress}
              refreshKey={refreshKey}
              fetchFn={fetchFn}
            />
            <PortfolioPnlStrip
              wallet={connectedAddress}
              intel={intel.walletIntel}
              loading={intel.intelLoading}
            />
            <UnifiedSummaryStrip
              summary={summary}
              perpsAccount={perpsAccount}
              perpsLoading={perpsLoading}
            />
            <PortfolioRiskRadar risk={intel.risk} loading={intel.riskLoading} />
          </>
        ) : (
          <p className={styles["lede"]}>
            Unified Solana spot holdings, perpetual positions, and browser watchlist.
          </p>
        )}
      </div>

      <PortfolioSide
        connectedAddress={connectedAddress}
        summary={summary}
        perpPositionsCount={perpPositionsCount}
        savedTokens={savedTokens}
        onToggleBookmark={(mint) => liveBookmarks.toggle(mint)}
        onDeposit={openDeposit}
        onWithdraw={() => setWithdrawOpen(true)}
      />

      <div className={styles["pfTabsArea"]}>
        <div className={styles["tabs"]} role="tablist" aria-label="Portfolio sections">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              id={`portfolio-tab-${item.id}`}
              role="tab"
              aria-selected={activeTab === item.id}
              aria-controls={`portfolio-panel-${item.id}`}
              className={cx(styles["tab"], activeTab === item.id && styles["tabActive"])}
              onClick={() => switchTab(item.id)}
            >
              {item.label}
              {item.count !== null ? (
                <span className={styles["tabCount"]}>{item.count}</span>
              ) : null}
            </button>
          ))}
        </div>

        {activeTab === "holdings" ? (
          <HoldingsPanel
            connected={connectedAddress !== null}
            summary={summary}
            loadError={balances.status === "error"}
            news={news}
            riskByMint={intel.riskByMint}
          />
        ) : activeTab === "positions" ? (
          <PortfolioPerpsSection
            connected={connectedAddress !== null}
            account={perpsAccount}
            loading={perpsLoading}
            error={perpsError}
            onRetry={connectedAddress !== null ? refreshUnifiedAccount : undefined}
            fetchFn={fetchFn}
          />
        ) : activeTab === "analytics" && connectedAddress !== null ? (
          <div
            id="portfolio-panel-analytics"
            role="tabpanel"
            aria-labelledby="portfolio-tab-analytics"
          >
            <PortfolioInsights
              summary={summary}
              savedTokens={savedTokens}
              connectedAddress={connectedAddress}
              perpsAccount={perpsAccount}
              solChange24hPct={solChange24hPct}
            />
          </div>
        ) : activeTab === "intel" && connectedAddress !== null ? (
          <div id="portfolio-panel-intel" role="tabpanel" aria-labelledby="portfolio-tab-intel">
            <PortfolioBagBrief
              holdings={summary?.holdings ?? []}
              perpsPositions={perpsAccount?.positions ?? []}
              news={news}
            />
          </div>
        ) : activeTab === "orders" && connectedAddress !== null ? (
          <div id="portfolio-panel-orders" role="tabpanel" aria-labelledby="portfolio-tab-orders">
            <PortfolioOrdersTable wallet={connectedAddress} />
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
          {openSharedDeposit === null ? (
            <DepositModal
              open={depositOpen}
              address={connectedAddress}
              onClose={() => setDepositOpen(false)}
            />
          ) : null}
          <WithdrawModal open={withdrawOpen} onClose={() => setWithdrawOpen(false)} />
        </>
      ) : null}
    </article>
  );
}
