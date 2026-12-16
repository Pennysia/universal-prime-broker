"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatCompact, formatCompactCount } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import type { TreasuriesWire, TreasuryCoinId } from "../markets/TreasuriesPanel";
import { Badge } from "../ui/Badge";
import { TreasuryEntityLogo } from "../ui/TreasuryEntityLogo";
import styles from "./TokenTreasuriesCard.module.css";

export interface TokenTreasuriesCardProps {
  readonly symbol: string;
  readonly coingeckoId?: string | null;
  readonly initialData?: TreasuriesWire | null;
  readonly fetchFn?: typeof fetch;
  readonly className?: string;
}

const SOL_SYMBOLS = new Set([
  "SOL",
  "WSOL",
  "MSOL",
  "JITOSOL",
  "JUPSOL",
  "BNSOL",
  "DSOL",
  "BSOL",
  "PSOL",
  "BBSOL",
  "HSOL",
  "INF",
  "STSOL",
]);
const BTC_SYMBOLS = new Set(["BTC", "WBTC", "CBBTC", "ZBTC", "TBTC", "SBTC", "FBTC", "LBTC"]);
const ETH_SYMBOLS = new Set(["ETH", "WETH", "STETH", "WSTETH", "CBETH", "RETH", "WEETH"]);

const SOL_IDS = new Set([
  "solana",
  "wrapped-solana",
  "msol",
  "jito-staked-sol",
  "jupiter-staked-sol",
  "binance-staked-sol",
  "drift-staked-sol",
  "blazestake-staked-sol",
  "phantom-staked-sol",
  "bybit-staked-sol",
  "helius-staked-sol",
  "socean-staked-sol",
]);
const BTC_IDS = new Set([
  "bitcoin",
  "wrapped-bitcoin",
  "coinbase-wrapped-btc",
  "wrapped-btc-wormhole",
  "tbtc",
  "zeus-network-zbtc",
]);
const ETH_IDS = new Set([
  "ethereum",
  "weth",
  "staked-ether",
  "wrapped-steth",
  "coinbase-wrapped-staked-eth",
  "rocket-pool-eth",
]);

const COIN_LABEL: Readonly<Record<TreasuryCoinId, "SOL" | "BTC" | "ETH">> = {
  solana: "SOL",
  bitcoin: "BTC",
  ethereum: "ETH",
};

const MAX_ROWS = 5;
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Resolves SOL/BTC/ETH (including wrapped/staked variants) to a public treasury coin id, or null. */
export function resolveTreasuryCoin(
  symbol: string,
  coingeckoId?: string | null,
): TreasuryCoinId | null {
  const cg = coingeckoId?.trim().toLowerCase() ?? "";
  if (cg !== "") {
    if (SOL_IDS.has(cg)) return "solana";
    if (BTC_IDS.has(cg)) return "bitcoin";
    if (ETH_IDS.has(cg)) return "ethereum";
  }
  const sym = symbol.trim().toUpperCase();
  if (SOL_SYMBOLS.has(sym)) return "solana";
  if (BTC_SYMBOLS.has(sym)) return "bitcoin";
  if (ETH_SYMBOLS.has(sym)) return "ethereum";
  return null;
}

/** Public company & government treasuries card for `/t/[symbol]`; returns null for non-treasury tokens. */
export function TokenTreasuriesCard({
  symbol,
  coingeckoId,
  initialData,
  fetchFn = defaultFetch,
  className,
}: TokenTreasuriesCardProps) {
  const coin = resolveTreasuryCoin(symbol, coingeckoId);
  const [data, setData] = useState<TreasuriesWire | null>(initialData ?? null);
  const [loading, setLoading] = useState<boolean>(coin !== null && initialData === undefined);

  useEffect(() => {
    if (coin === null || initialData !== undefined) {
      if (initialData !== undefined) setData(initialData);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    void fetchFn(`/api/v1/market/treasuries?coin=${encodeURIComponent(coin)}`, {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<TreasuriesWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && "ledger" in body) {
          setData(body);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [coin, initialData, fetchFn]);

  if (coin === null) return null;

  const assetSym = COIN_LABEL[coin];
  const topRows = (data?.ledger ?? []).slice(0, MAX_ROWS);
  const hasLive = data !== null && data.source !== null;

  return (
    <section
      className={cx(styles["card"], className)}
      aria-label={`${assetSym} public corporate and government treasuries`}
      aria-busy={loading}
    >
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h3 className={styles["title"]}>Public Treasuries ({assetSym})</h3>
          <span className={styles["sub"]}>
            Disclosed public company and government {assetSym} holdings
            {symbol.toUpperCase() !== assetSym ? ` · underlying for ${symbol}` : ""}
          </span>
        </div>
        <div className={styles["headRight"]}>
          {hasLive && data.pctOfTotalSupply !== null ? (
            <Badge tone="positive">{data.pctOfTotalSupply.toFixed(2)}% of supply</Badge>
          ) : null}
          <Link href="/explore?tab=markets&section=treasuries" className={styles["ledgerLink"]}>
            Full ledger →
          </Link>
        </div>
      </div>

      {loading ? (
        <p className={styles["empty"]} role="status">
          Loading {assetSym} public treasury holdings…
        </p>
      ) : !hasLive ? (
        <p className={styles["empty"]} role="status">
          Public treasury holdings for {assetSym} are temporarily unavailable
          {data?.reason ? ` (${data.reason})` : ""}.
        </p>
      ) : (
        <>
          <dl className={styles["kpiGrid"]}>
            <div className={styles["kpiCell"]}>
              <dt>Total Public Holdings</dt>
              <dd>
                {data.totalHoldings !== null
                  ? `${formatCompactCount(data.totalHoldings)} ${assetSym}`
                  : DASH}
              </dd>
            </div>
            <div className={styles["kpiCell"]}>
              <dt>Total Treasury Value</dt>
              <dd>{formatCompact(data.totalValueUsd)}</dd>
            </div>
            <div className={styles["kpiCell"]}>
              <dt>Entities Reporting</dt>
              <dd>
                {data.companies.holderCount + data.governments.holderCount}
                <span className={styles["kpiMeta"]}>
                  {" "}
                  ({data.companies.holderCount} corp · {data.governments.holderCount} gov)
                </span>
              </dd>
            </div>
          </dl>

          {topRows.length > 0 ? (
            <div className={styles["tableWrap"]}>
              <table className={styles["table"]}>
                <thead>
                  <tr>
                    <th>Entity</th>
                    <th>Country</th>
                    <th className={styles["num"]}>Holdings</th>
                    <th className={styles["num"]}>Current USD</th>
                    <th className={styles["num"]}>% Supply</th>
                  </tr>
                </thead>
                <tbody>
                  {topRows.map((row) => (
                    <tr key={`${row.entityType}-${row.name}`}>
                      <td>
                        <div className={styles["entityRow"]}>
                          <TreasuryEntityLogo
                            entityType={row.entityType}
                            name={row.name}
                            symbol={row.symbol}
                            country={row.country}
                            size={20}
                          />
                          <span className={styles["entityName"]}>{row.name}</span>
                          {row.symbol !== null ? (
                            <span className={styles["entitySub"]}>{row.symbol}</span>
                          ) : null}
                        </div>
                      </td>
                      <td>{row.country ?? DASH}</td>
                      <td className={styles["num"]}>
                        {row.totalHoldings !== null
                          ? `${formatCompactCount(row.totalHoldings)} ${assetSym}`
                          : DASH}
                      </td>
                      <td className={styles["num"]}>{formatCompact(row.currentValueUsd)}</td>
                      <td className={styles["num"]}>
                        {row.pctOfTotalSupply !== null
                          ? `${row.pctOfTotalSupply.toFixed(2)}%`
                          : DASH}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles["empty"]}>No public treasury holders reported for {assetSym}.</p>
          )}
        </>
      )}

      <p className={styles["credit"]}>Public treasury holdings provided by CoinGecko.</p>
    </section>
  );
}
