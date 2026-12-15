"use client";

import { isAddress } from "@upb/core/model/amount";
import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import styles from "./WalletProfiler.module.css";
import {
  formatDecimalAmount,
  formatTransferAge,
  type WalletIntelTransferWire,
  walletProfilerHref,
  walletTokenHref,
} from "./wallet-intel-api";

export function TransfersLedgerTable({
  transfers,
  error,
  nowMs,
}: {
  readonly transfers: readonly WalletIntelTransferWire[];
  readonly error: string | null;
  readonly nowMs: number;
}) {
  return (
    <section className={styles["section"]} aria-labelledby="wp-transfers-heading">
      <div className={styles["sectionHead"]}>
        <div>
          <h2 id="wp-transfers-heading" className={styles["sectionTitle"]}>
            Recent SPL Transfers Ledger
          </h2>
          <p className={styles["sectionSub"]}>
            Trace inbound funding sources and outbound distribution wallets
          </p>
        </div>
        <span className={styles["countPill"]}>{transfers.length}</span>
      </div>

      {error !== null ? (
        <p className={styles["sectionNotice"]} role="status">
          {error}
        </p>
      ) : transfers.length === 0 ? (
        <p className={styles["emptyNote"]}>No recent SPL transfers recorded for this wallet.</p>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Dir</th>
                <th scope="col">Token</th>
                <th scope="col" className={styles["num"]}>
                  Amount
                </th>
                <th scope="col">Counterparty</th>
                <th scope="col" className={styles["num"]}>
                  Age
                </th>
                <th scope="col" className={styles["num"]}>
                  Tx
                </th>
              </tr>
            </thead>
            <tbody>
              {transfers.map((tx) => {
                const tokenHref = walletTokenHref(tx.reviewedSymbol, tx.symbol, tx.tokenAddress);
                const tokenLabel =
                  tx.symbol ?? (tx.tokenAddress !== null ? shortAddress(tx.tokenAddress) : "SPL");
                const counterparty = tx.direction === "in" ? tx.fromAddress : tx.toAddress;
                const canProfileCounterparty = counterparty !== null && isAddress(counterparty);
                return (
                  <tr key={`${tx.txHash}-${tx.direction}-${tx.tokenAddress ?? "spl"}`}>
                    <td>
                      <span
                        className={cx(
                          styles["dirBadge"],
                          tx.direction === "in" ? styles["dirIn"] : styles["dirOut"],
                        )}
                      >
                        {tx.direction === "in" ? "IN" : "OUT"}
                      </span>
                    </td>
                    <td>
                      {tokenHref !== null ? (
                        <Link href={tokenHref} className={styles["tokenLink"]}>
                          {tokenLabel}
                        </Link>
                      ) : (
                        <span className={styles["tokenLink"]}>{tokenLabel}</span>
                      )}
                    </td>
                    <td className={cx(styles["num"], styles["mono"])}>
                      {formatDecimalAmount(tx.amount)}
                    </td>
                    <td>
                      {canProfileCounterparty ? (
                        <Link
                          href={walletProfilerHref(counterparty)}
                          className={styles["addrLink"]}
                        >
                          {shortAddress(counterparty)}
                        </Link>
                      ) : counterparty !== null ? (
                        <span className={styles["mono"]}>{shortAddress(counterparty)}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className={cx(styles["num"], styles["muted"])}>
                      {formatTransferAge(tx.blockTimestamp, nowMs)}
                    </td>
                    <td className={styles["num"]}>
                      <a
                        href={`https://solscan.io/tx/${encodeURIComponent(tx.txHash)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles["actionLink"]}
                      >
                        {tx.txHash.slice(0, 6)}… ↗
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
