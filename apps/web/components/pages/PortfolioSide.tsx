"use client";

import Link from "next/link";
import { type EnrichedToken, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import {
  computeUnifiedEquityText,
  formatSignedUsdDecimal,
  formatUsdDecimal,
  type PerpsAccountWire,
  parseSignedUsdE18,
} from "../account/perps-account-api";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { WalletButton } from "../wallet/WalletButton";
import { PortfolioInsights } from "./PortfolioInsights";
import styles from "./pages.module.css";
import type { PortfolioSummary } from "./portfolio-math";
import { StarButton } from "./TokenCard";

export interface UnifiedSummaryStripProps {
  readonly summary: PortfolioSummary | null;
  readonly perpsAccount: PerpsAccountWire | null;
  readonly perpsLoading: boolean;
  readonly savedTokens: readonly EnrichedToken[];
  readonly connectedAddress: string;
  readonly solChange24hPct?: number | null;
}

/** Unified Prime Broker account summary strip combining Spot equity, 24h move, Perp margin & PnL, and Cash. */
export function UnifiedSummaryStrip({
  summary,
  perpsAccount,
  perpsLoading,
  savedTokens,
  connectedAddress,
  solChange24hPct = null,
}: UnifiedSummaryStripProps) {
  const unifiedEquityText = computeUnifiedEquityText(
    summary?.totalReviewedUsd ?? null,
    perpsAccount,
  );
  const perpPnlE18 =
    perpsAccount !== null ? parseSignedUsdE18(perpsAccount.totalUnrealizedPnlUsd) : null;
  const perpPositionsCount = perpsAccount !== null ? perpsAccount.positions.length : null;
  const pnlTone =
    perpPnlE18 !== null && perpPnlE18 > 0n
      ? styles["upText"]
      : perpPnlE18 !== null && perpPnlE18 < 0n
        ? styles["downText"]
        : undefined;

  return (
    <section className={styles["pfSummaryArea"]} aria-label="Unified Prime Broker account">
      <div className={styles["pfTotalBlock"]}>
        <span className={styles["pfTotalLabel"]}>Total unified equity</span>
        <div className={styles["pfTotalRow"]}>
          <p className={styles["pfTotalValue"]}>{unifiedEquityText}</p>
          {summary?.weightedChange24hPct !== null && summary?.weightedChange24hPct !== undefined ? (
            <span className={styles["pfMoveBadge"]}>
              <ChangeBadge value={summary.weightedChange24hPct} variant="pill" />
              <span className={styles["statNote"]}>24h weighted</span>
            </span>
          ) : null}
        </div>
      </div>
      <dl className={styles["stats4"]}>
        <div className={styles["stat"]}>
          <dt>Spot value</dt>
          <dd className={styles["statValue"]}>
            {summary === null ? "—" : formatUsd(summary.totalReviewedUsd)}
          </dd>
          <dd className={styles["statNote"]}>
            Total reviewed value · {summary === null ? "—" : summary.solBalanceText}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Perp margin &amp; PnL</dt>
          <dd className={styles["statValue"]}>
            {perpsAccount === null ? "—" : formatUsdDecimal(perpsAccount.totalCollateralUsd)}
          </dd>
          <dd className={styles["statNote"]}>
            {perpsAccount === null ? (
              perpsLoading ? (
                "Reading perp venues…"
              ) : (
                "Pacifica · Jupiter Perps · Phoenix Perps"
              )
            ) : (
              <>
                Unrealized{" "}
                <span className={pnlTone}>
                  {formatSignedUsdDecimal(perpsAccount.totalUnrealizedPnlUsd)}
                </span>
              </>
            )}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Open perp positions</dt>
          <dd className={styles["statValue"]}>
            {perpPositionsCount === null ? "—" : String(perpPositionsCount)}
          </dd>
          <dd className={styles["statNote"]}>Pacifica · Jupiter Perps · Phoenix Perps</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Cash (USDC)</dt>
          <dd className={styles["statValue"]}>{summary === null ? "—" : summary.cashUsdcText}</dd>
          <dd className={styles["statNote"]}>Available for spot &amp; margin</dd>
        </div>
      </dl>
      <PortfolioInsights
        summary={summary}
        savedTokens={savedTokens}
        connectedAddress={connectedAddress}
        perpsAccount={perpsAccount}
        solChange24hPct={solChange24hPct}
      />
    </section>
  );
}

function SideWatchlistCard({
  savedTokens,
  connected,
  onToggleBookmark,
}: {
  readonly savedTokens: readonly EnrichedToken[];
  readonly connected: boolean;
  readonly onToggleBookmark: (mint: string) => void;
}) {
  return (
    <section className={styles["pfWatchCard"]} aria-labelledby="pf-side-watchlist-h">
      <div className={styles["pfWatchHead"]}>
        <div className={styles["pfWatchTitleGroup"]}>
          <h2 id="pf-side-watchlist-h" className={styles["pfWatchTitle"]}>
            Watchlist
          </h2>
          <span className={styles["countPill"]}>{savedTokens.length}</span>
        </div>
        <Link href="/bookmarks" className={styles["pfWatchManage"]}>
          Manage →
        </Link>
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
  readonly perpPositionsCount: number | null;
  readonly savedTokens: readonly EnrichedToken[];
  readonly onToggleBookmark: (mint: string) => void;
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
}

/** Sticky right-column actions & figures + live Watchlist rail for /portfolio. */
export function PortfolioSide({
  connectedAddress,
  summary,
  perpPositionsCount,
  savedTokens,
  onToggleBookmark,
  onDeposit,
  onWithdraw,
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
            <Link
              href={`/report?wallet=${encodeURIComponent(connectedAddress)}`}
              className={styles["pfAction"]}
            >
              <ActionIcon path="M4 19h16M7 15v-4M12 15V7M17 15v-6" />
              <span>Run Fill Report →</span>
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
        </>
      ) : null}

      <SideWatchlistCard
        savedTokens={savedTokens}
        connected={connectedAddress !== null}
        onToggleBookmark={onToggleBookmark}
      />
    </aside>
  );
}
