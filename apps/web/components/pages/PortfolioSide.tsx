"use client";

import Link from "next/link";
import { WalletButton } from "../wallet/WalletButton";
import styles from "./pages.module.css";
import type { PortfolioSummary } from "./portfolio-math";

export interface PortfolioSideProps {
  readonly connectedAddress: string | null;
  readonly summary: PortfolioSummary | null;
  readonly watchlistCount: number;
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
}

/** Sticky right-column actions & figures rail (or wallet connect prompt) for /portfolio. */
export function PortfolioSide({
  connectedAddress,
  summary,
  watchlistCount,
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
              <dt>Tokens held</dt>
              <dd>{summary === null ? "—" : summary.holdings.length}</dd>
            </div>
            <div>
              <dt>Watchlist</dt>
              <dd>{watchlistCount}</dd>
            </div>
          </dl>
        </>
      ) : (
        <div className={styles["pfSideConnect"]}>
          <h2 className={styles["emptyTitle"]}>Connect a wallet to view your holdings</h2>
          <p className={styles["emptyBody"]}>
            Pennysia reads native SOL and reviewed SPL token balances directly from Solana RPC with
            zero custody. Nothing is signed and nothing leaves your wallet.
          </p>
          <WalletButton />
        </div>
      )}
    </aside>
  );
}
