"use client";

import Link from "next/link";
import { type EnrichedToken, formatUsd } from "../../lib/market/catalog";
import {
  computeUnifiedEquityText,
  formatSignedUsdDecimal,
  formatUsdDecimal,
  type PerpsAccountWire,
  parseSignedUsdE18,
} from "../account/perps-account-api";
import { ChangeBadge } from "../visuals/Change";
import { WalletButton } from "../wallet/WalletButton";
import { PortfolioInsights } from "./PortfolioInsights";
import styles from "./pages.module.css";
import type { PortfolioSummary } from "./portfolio-math";

export interface UnifiedSummaryStripProps {
  readonly summary: PortfolioSummary | null;
  readonly perpsAccount: PerpsAccountWire | null;
  readonly perpsLoading: boolean;
  readonly savedTokens: readonly EnrichedToken[];
  readonly connectedAddress: string;
}

/** Unified Prime Broker account summary strip combining Spot equity, 24h move, Perp margin & PnL, and Cash. */
export function UnifiedSummaryStrip({
  summary,
  perpsAccount,
  perpsLoading,
  savedTokens,
  connectedAddress,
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
                "Pacifica · Phoenix Perps"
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
          <dd className={styles["statNote"]}>Pacifica + Phoenix Perps</dd>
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
      />
    </section>
  );
}

export interface PortfolioSideProps {
  readonly connectedAddress: string | null;
  readonly summary: PortfolioSummary | null;
  readonly perpPositionsCount: number | null;
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
}

/** Sticky right-column actions & figures rail (or wallet connect prompt) for /portfolio. */
export function PortfolioSide({
  connectedAddress,
  summary,
  perpPositionsCount,
  onDeposit,
  onWithdraw,
}: PortfolioSideProps) {
  return (
    <aside
      className={styles["pfSide"]}
      aria-label={connectedAddress !== null ? "Actions and figures" : "Connect wallet"}
    >
      {connectedAddress !== null ? (
        <>
          <div className={styles["pfActionsGrid"]}>
            <button type="button" className={styles["pfAction"]} onClick={onDeposit}>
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
                <path d="M12 4v12M6 10l6 6 6-6M5 20h14" />
              </svg>
              <span>Deposit</span>
            </button>
            <button type="button" className={styles["pfAction"]} onClick={onWithdraw}>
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
                <path d="M12 16V4M6 10l6-6 6 6M5 20h14" />
              </svg>
              <span>Withdraw</span>
            </button>
            <Link
              href={`/report?wallet=${encodeURIComponent(connectedAddress)}`}
              className={styles["pfAction"]}
            >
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
                <path d="M4 19h16M7 15v-4M12 15V7M17 15v-6" />
              </svg>
              <span>Run Fill Report →</span>
            </Link>
            <a
              href={`https://solscan.io/account/${encodeURIComponent(connectedAddress)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["pfAction"]}
            >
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
                <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
              </svg>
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
      ) : (
        <div className={styles["pfSideConnect"]}>
          <h2 className={styles["emptyTitle"]}>Connect a wallet to view your holdings</h2>
          <p className={styles["emptyBody"]}>
            Pennysia reads native SOL, reviewed SPL balances, and public perpetual positions
            directly from Solana &amp; venue feeds with zero custody. Nothing is signed and nothing
            leaves your wallet.
          </p>
          <WalletButton />
        </div>
      )}
    </aside>
  );
}
