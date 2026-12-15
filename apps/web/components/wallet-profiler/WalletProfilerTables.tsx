"use client";

import Link from "next/link";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { ChangeBadge } from "../visuals/Change";
import styles from "./WalletProfiler.module.css";
import {
  formatDecimalAmount,
  formatSignedUsdValue,
  type WalletIntelBalanceWire,
  type WalletIntelTokenStatWire,
  walletTokenHref,
} from "./wallet-intel-api";

function pnlClass(value: number | null): string | undefined {
  if (value === null || !Number.isFinite(value) || value === 0) return undefined;
  return value > 0 ? styles["pos"] : styles["neg"];
}

export function BagCompositionTable({
  balances,
  error,
}: {
  readonly balances: readonly WalletIntelBalanceWire[];
  readonly error: string | null;
}) {
  return (
    <section className={styles["section"]} aria-labelledby="wp-bag-heading">
      <div className={styles["sectionHead"]}>
        <div>
          <h2 id="wp-bag-heading" className={styles["sectionTitle"]}>
            SPL Bag Composition
          </h2>
          <p className={styles["sectionSub"]}>Current on-chain SPL holdings with live valuation</p>
        </div>
        <span className={styles["countPill"]}>{balances.length}</span>
      </div>

      {error !== null ? (
        <p className={styles["sectionNotice"]} role="status">
          {error}
        </p>
      ) : balances.length === 0 ? (
        <p className={styles["emptyNote"]}>No SPL balances reported for this wallet.</p>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col" className={styles["num"]}>
                  Balance
                </th>
                <th scope="col" className={styles["num"]}>
                  Price
                </th>
                <th scope="col" className={styles["num"]}>
                  24h
                </th>
                <th scope="col" className={styles["num"]}>
                  Value
                </th>
                <th scope="col" className={cx(styles["num"], styles["hideSm"])}>
                  Pool Liq
                </th>
                <th scope="col" className={styles["num"]}>
                  Trade
                </th>
              </tr>
            </thead>
            <tbody>
              {balances.map((row) => {
                const href = walletTokenHref(row.reviewedSymbol, row.symbol, row.address);
                const label = row.symbol ?? shortAddress(row.address);
                return (
                  <tr key={row.address}>
                    <td>
                      <div className={styles["tokenCell"]}>
                        {href !== null ? (
                          <Link href={href} className={styles["tokenLink"]}>
                            {label}
                          </Link>
                        ) : (
                          <span className={styles["tokenLink"]}>{label}</span>
                        )}
                        <span className={styles["tokenSub"]}>
                          {row.name ?? shortAddress(row.address)}
                        </span>
                      </div>
                    </td>
                    <td className={cx(styles["num"], styles["mono"])}>
                      {formatDecimalAmount(row.balance)}
                    </td>
                    <td className={styles["num"]}>{formatUsd(row.priceUsd)}</td>
                    <td className={styles["num"]}>
                      <ChangeBadge value={row.change24hPct} variant="arrow" />
                    </td>
                    <td className={cx(styles["num"], styles["bold"])}>{formatUsd(row.valueUsd)}</td>
                    <td className={cx(styles["num"], styles["hideSm"])}>
                      {formatCompact(row.totalReserveUsd)}
                    </td>
                    <td className={styles["num"]}>
                      {href !== null ? (
                        <Link href={href} className={styles["actionLink"]}>
                          Trade →
                        </Link>
                      ) : (
                        "—"
                      )}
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

export function TokenPnlTable({
  stats,
  error,
}: {
  readonly stats: readonly WalletIntelTokenStatWire[];
  readonly error: string | null;
}) {
  return (
    <section className={styles["section"]} aria-labelledby="wp-pnl-heading">
      <div className={styles["sectionHead"]}>
        <div>
          <h2 id="wp-pnl-heading" className={styles["sectionTitle"]}>
            Token PnL Breakdown
          </h2>
          <p className={styles["sectionSub"]}>
            Realized and unrealized performance per traded SPL asset
          </p>
        </div>
        <span className={styles["countPill"]}>{stats.length}</span>
      </div>

      {error !== null ? (
        <p className={styles["sectionNotice"]} role="status">
          {error}
        </p>
      ) : stats.length === 0 ? (
        <p className={styles["emptyNote"]}>No token PnL history returned for this wallet.</p>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col" className={styles["num"]}>
                  Realized PnL
                </th>
                <th scope="col" className={styles["num"]}>
                  Unrealized PnL
                </th>
                <th scope="col" className={cx(styles["num"], styles["hideSm"])}>
                  Avg Buy / Sell
                </th>
                <th scope="col" className={cx(styles["num"], styles["hideSm"])}>
                  Buys / Sells
                </th>
                <th scope="col" className={styles["num"]}>
                  Volume
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.map((row) => {
                const href = walletTokenHref(row.reviewedSymbol, row.symbol, row.address);
                const label = row.symbol ?? shortAddress(row.address);
                const vol =
                  row.totalBuyUsd !== null || row.totalSellUsd !== null
                    ? (row.totalBuyUsd ?? 0) + (row.totalSellUsd ?? 0)
                    : null;
                return (
                  <tr key={row.address}>
                    <td>
                      <div className={styles["tokenCell"]}>
                        {href !== null ? (
                          <Link href={href} className={styles["tokenLink"]}>
                            {label}
                          </Link>
                        ) : (
                          <span className={styles["tokenLink"]}>{label}</span>
                        )}
                        <span className={styles["tokenSub"]}>
                          {row.name ?? shortAddress(row.address)}
                        </span>
                      </div>
                    </td>
                    <td className={cx(styles["num"], styles["bold"], pnlClass(row.realizedPnlUsd))}>
                      {formatSignedUsdValue(row.realizedPnlUsd)}
                    </td>
                    <td className={cx(styles["num"], pnlClass(row.unrealizedPnlUsd))}>
                      {formatSignedUsdValue(row.unrealizedPnlUsd)}
                    </td>
                    <td className={cx(styles["num"], styles["hideSm"])}>
                      {formatUsd(row.avgBuyPriceUsd)} / {formatUsd(row.avgSellPriceUsd)}
                    </td>
                    <td className={cx(styles["num"], styles["hideSm"])}>
                      {row.totalBuyCount ?? "—"} / {row.totalSellCount ?? "—"}
                    </td>
                    <td className={styles["num"]}>{formatCompact(vol)}</td>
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
