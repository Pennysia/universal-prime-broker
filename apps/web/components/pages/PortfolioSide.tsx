"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  hydrateWalletWatchlist,
  readBookmarkMints,
  syncWalletWatchlist,
} from "../../lib/market/bookmarks";
import { type EnrichedToken, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { useWalletSigner } from "../../lib/wallet/WalletProvider";
import { ActiveAlertsCard } from "../account/ActiveAlertsCard";
import { IdleYieldCard } from "../account/IdleYieldCard";
import { PrimeFinancingCard } from "../account/PrimeFinancingCard";
import { RentReclaimCard } from "../account/RentReclaimCard";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { WalletButton } from "../wallet/WalletButton";
import styles from "./pages.module.css";
import type { PortfolioSummary } from "./portfolio-math";
import { StarButton } from "./TokenCard";

function SideWatchlistCard({
  savedTokens,
  connectedAddress,
  onToggleBookmark,
  fetchFn,
}: {
  readonly savedTokens: readonly EnrichedToken[];
  readonly connectedAddress: string | null;
  readonly onToggleBookmark: (mint: string) => void;
  readonly fetchFn?: typeof fetch | undefined;
}) {
  const connected = connectedAddress !== null;
  const signer = useWalletSigner();
  const [syncNote, setSyncNote] = useState<string | null>(null);

  useEffect(() => {
    if (connectedAddress === null) return;
    const ctrl = new AbortController();
    void hydrateWalletWatchlist(connectedAddress, fetchFn ?? fetch, ctrl.signal);
    return () => ctrl.abort();
  }, [connectedAddress, fetchFn]);

  const handleSync = async () => {
    if (signer === null) return;
    setSyncNote("Syncing…");
    const allMints = [...new Set([...readBookmarkMints(), ...savedTokens.map((t) => t.mint)])];
    const res = await syncWalletWatchlist(signer, allMints, fetchFn ?? fetch);
    setSyncNote(res.ok ? "Synced" : (res.error ?? "Sync failed"));
    window.setTimeout(() => setSyncNote(null), 2500);
  };

  return (
    <section className={styles["pfWatchCard"]} aria-labelledby="pf-side-watchlist-h">
      <div className={styles["pfWatchHead"]}>
        <div className={styles["pfWatchTitleGroup"]}>
          <h2 id="pf-side-watchlist-h" className={styles["pfWatchTitle"]}>
            Watchlist
          </h2>
          <span className={styles["countPill"]}>{savedTokens.length}</span>
        </div>
        <div className={styles["pfWatchTitleGroup"]}>
          {connected && signer?.signMessage !== undefined ? (
            <button
              type="button"
              className={styles["pfWatchManage"]}
              onClick={() => void handleSync()}
            >
              {syncNote ?? "Sync"}
            </button>
          ) : null}
          <Link href="/bookmarks" className={styles["pfWatchManage"]}>
            Manage →
          </Link>
        </div>
      </div>

      {savedTokens.length === 0 ? (
        <div className={styles["pfWatchEmpty"]}>
          <p className={styles["emptyBody"]}>
            No tokens saved right now. Bookmark tokens to track live prices here.
          </p>
          <div className={styles["pfWatchEmptyActions"]}>
            {!connected ? <WalletButton /> : null}
            <Link href="/bookmarks" className={styles["ghostLink"]}>
              Browse watchlist
            </Link>
          </div>
        </div>
      ) : (
        <ul className={styles["pfWatchList"]}>
          {savedTokens.map((token) => (
            <li key={token.mint} className={styles["pfWatchRow"]}>
              <Link href={tokenPath(token.symbol)} className={styles["pfWatchLink"]}>
                <span className={styles["logo28"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={24}
                  />
                </span>
                <span className={styles["pfWatchNames"]}>
                  <span className={styles["pfWatchSym"]}>{token.symbol}</span>
                  <span className={styles["pfWatchName"]}>{token.name}</span>
                </span>
                <span className={styles["pfWatchNums"]}>
                  <span className={styles["pfWatchPrice"]}>{formatUsd(token.priceUsd)}</span>
                  <ChangeBadge value={token.change24hPct} variant="arrow" />
                </span>
              </Link>
              <StarButton
                symbol={token.symbol}
                saved
                onToggle={() => onToggleBookmark(token.mint)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ActionIcon({ path }: { readonly path: string }) {
  return (
    <svg
      className={styles["pfActionIcon"]}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

export interface PortfolioSideProps {
  readonly connectedAddress: string | null;
  readonly summary: PortfolioSummary | null;
  readonly balances?: WalletBalances | null | undefined;
  readonly enrichedTokens?: readonly EnrichedToken[] | undefined;
  readonly perpPositionsCount: number | null;
  readonly savedTokens: readonly EnrichedToken[];
  readonly onToggleBookmark: (mint: string) => void;
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
  readonly onRefresh?: (() => void) | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}

/** Sticky right-column actions, rent reclaim, idle-SOL yield & Watchlist rail for /portfolio. */
export function PortfolioSide({
  connectedAddress,
  summary,
  balances,
  enrichedTokens = [],
  perpPositionsCount,
  savedTokens,
  onToggleBookmark,
  onDeposit,
  onWithdraw,
  onRefresh,
  fetchFn,
}: PortfolioSideProps) {
  return (
    <aside
      className={styles["pfSide"]}
      aria-label={connectedAddress !== null ? "Actions, figures, and watchlist" : "Watchlist"}
    >
      {connectedAddress !== null ? (
        <>
          <div className={styles["pfActionsGrid"]}>
            <button type="button" className={styles["pfAction"]} onClick={onDeposit}>
              <ActionIcon path="M12 4v12M6 10l6 6 6-6M5 20h14" />
              <span>Deposit</span>
            </button>
            <button type="button" className={styles["pfAction"]} onClick={onWithdraw}>
              <ActionIcon path="M12 16V4M6 10l6-6 6 6M5 20h14" />
              <span>Withdraw</span>
            </button>
            <Link href="/t/SOL" className={styles["pfAction"]}>
              <ActionIcon path="M7 7h11l-3-3M17 17H6l3 3" />
              <span>Trade Spot &amp; Perps</span>
            </Link>
            <a
              href={`https://solscan.io/account/${encodeURIComponent(connectedAddress)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["pfAction"]}
            >
              <ActionIcon path="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
              <span>Explorer</span>
            </a>
          </div>
          <dl className={styles["pfFigures"]}>
            <div>
              <dt>Cash (USDC)</dt>
              <dd>{summary === null ? "—" : summary.cashUsdcText}</dd>
            </div>
            <div>
              <dt>Holdings</dt>
              <dd>{summary === null ? "—" : summary.holdings.length}</dd>
            </div>
            <div>
              <dt>Perp pos.</dt>
              <dd>{perpPositionsCount === null ? "—" : perpPositionsCount}</dd>
            </div>
          </dl>
          <RentReclaimCard
            wallet={connectedAddress}
            onReclaimed={onRefresh}
            {...(fetchFn !== undefined ? { fetchFn } : {})}
          />
          <IdleYieldCard balances={balances} tokens={enrichedTokens} />
          <PrimeFinancingCard
            wallet={connectedAddress}
            {...(fetchFn !== undefined ? { fetchFn } : {})}
          />
          <ActiveAlertsCard {...(fetchFn !== undefined ? { fetchFn } : {})} />
        </>
      ) : null}

      <SideWatchlistCard
        savedTokens={savedTokens}
        connectedAddress={connectedAddress}
        onToggleBookmark={onToggleBookmark}
        fetchFn={fetchFn}
      />
    </aside>
  );
}
