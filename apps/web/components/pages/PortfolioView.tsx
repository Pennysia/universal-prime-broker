"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import type { WalletState } from "../../lib/wallet/store";
import { useWallet } from "../../lib/wallet/WalletProvider";
import { DepositModal } from "../account/DepositModal";
import { PortfolioOrdersTable } from "../account/PortfolioOrdersTable";
import { PortfolioPerpsSection } from "../account/PortfolioPerpsSection";
import { loadPerpsAccount, type PerpsAccountWire } from "../account/perps-account-api";
import { WithdrawModal } from "../account/WithdrawModal";
import { HoldingsPanel, WatchlistTabPanel } from "./PortfolioPanels";
import { PortfolioSide, UnifiedSummaryStrip } from "./PortfolioSide";
import { PrimeEquityBanner } from "./PrimeEquityBanner";
import styles from "./pages.module.css";
import { buildPortfolioSummary } from "./portfolio-math";
import { type PortfolioTab, parsePortfolioTab } from "./query-params";

export { type PortfolioTab, parsePortfolioTab };

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface PortfolioViewProps {
  readonly initialTab?: PortfolioTab;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialBalances?: WalletBalances;
  readonly initialPerpsAccount?: PerpsAccountWire | null;
  readonly initialBookmarks?: ReadonlySet<string>;
  readonly walletOverride?: WalletState;
  readonly fetchFn?: typeof fetch;
}

export function PortfolioView({
  initialTab = "holdings",
  initialMarket,
  initialBalances,
  initialPerpsAccount,
  initialBookmarks,
  walletOverride,
  fetchFn = defaultFetch,
}: PortfolioViewProps) {
  const [tab, setTab] = useState<PortfolioTab>(initialTab);
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [perpsAccount, setPerpsAccount] = useState<PerpsAccountWire | null>(
    initialPerpsAccount ?? null,
  );
  const [perpsLoading, setPerpsLoading] = useState(false);
  const [perpsError, setPerpsError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const liveWallet = useWallet();
  const wallet = walletOverride ?? liveWallet;
  const connectedAddress = wallet.status === "connected" ? wallet.address : null;

  const market = useResource("market", (api, signal) => api.market({ signal }));
  const balances = useResource(
    connectedAddress !== null && initialBalances === undefined
      ? `balances:${connectedAddress}:${refreshKey}`
      : null,
    (api, signal) => {
      if (connectedAddress === null) return Promise.reject(new Error("disconnected"));
      return api.balances(connectedAddress, { signal });
    },
  );

  const fetchPerps = useCallback(
    async (address: string, signal?: AbortSignal) => {
      setPerpsLoading(true);
      setPerpsError(null);
      const result = await loadPerpsAccount(address, fetchFn, signal);
      if (signal?.aborted) return;
      if (result.ok) {
        setPerpsAccount(result.data);
      } else if (result.message !== "aborted") {
        setPerpsError(result.message);
      }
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

  const refreshUnifiedAccount = useCallback(() => {
    if (connectedAddress === null) return;
    setRefreshKey((k) => k + 1);
    void fetchPerps(connectedAddress);
  }, [connectedAddress, fetchPerps]);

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
  const solChange24hPct = useMemo(
    () => enriched.find((t) => t.symbol === "SOL")?.change24hPct ?? null,
    [enriched],
  );
  const perpPositionsCount = perpsAccount !== null ? perpsAccount.positions.length : null;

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
            <p className={styles["lede"]}>
              Unified Solana spot holdings, perpetual positions, and browser watchlist.
            </p>
          )}
        </div>
      </header>

      {connectedAddress !== null ? (
        <div className={styles["pfSummaryArea"]}>
          <PrimeEquityBanner wallet={connectedAddress} refreshKey={refreshKey} fetchFn={fetchFn} />
          <UnifiedSummaryStrip
            summary={summary}
            perpsAccount={perpsAccount}
            perpsLoading={perpsLoading}
            savedTokens={savedTokens}
            connectedAddress={connectedAddress}
            solChange24hPct={solChange24hPct}
          />
        </div>
      ) : null}

      <PortfolioSide
        connectedAddress={connectedAddress}
        summary={summary}
        perpPositionsCount={perpPositionsCount}
        savedTokens={savedTokens}
        onToggleBookmark={(mint) => liveBookmarks.toggle(mint)}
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
            id="portfolio-tab-positions"
            role="tab"
            aria-selected={tab === "positions"}
            aria-controls="portfolio-panel-positions"
            className={cx(styles["tab"], tab === "positions" && styles["tabActive"])}
            onClick={() => switchTab("positions")}
          >
            Perp positions
            {perpPositionsCount !== null ? (
              <span className={styles["tabCount"]}>{perpPositionsCount}</span>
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
            {connectedAddress !== null &&
            perpsAccount !== null &&
            perpsAccount.positions.length > 0 ? (
              <PortfolioPerpsSection
                inline
                connected
                account={perpsAccount}
                loading={perpsLoading}
                error={perpsError}
                onRetry={refreshUnifiedAccount}
                fetchFn={fetchFn}
              />
            ) : null}
            {connectedAddress !== null ? <PortfolioOrdersTable wallet={connectedAddress} /> : null}
          </div>
        ) : tab === "positions" ? (
          <PortfolioPerpsSection
            connected={connectedAddress !== null}
            account={perpsAccount}
            loading={perpsLoading}
            error={perpsError}
            onRetry={connectedAddress !== null ? refreshUnifiedAccount : undefined}
            fetchFn={fetchFn}
          />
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
