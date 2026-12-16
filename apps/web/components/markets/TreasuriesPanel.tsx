"use client";

import { DASH } from "@upb/core/format";
import { useEffect, useMemo, useState } from "react";
import { formatCompact, formatCompactCount } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { SkeletonTable } from "../ui/Skeleton";
import { TreasuryEntityLogo } from "../ui/TreasuryEntityLogo";
import styles from "./TreasuriesPanel.module.css";

export type TreasuryCoinId = "solana" | "bitcoin" | "ethereum";
export type TreasuryEntityKind = "companies" | "governments";

export interface TreasuryLedgerRowWire {
  readonly entityType: TreasuryEntityKind;
  readonly name: string;
  readonly symbol: string | null;
  readonly country: string | null;
  readonly totalHoldings: number | null;
  readonly entryValueUsd: number | null;
  readonly currentValueUsd: number | null;
  readonly pctOfTotalSupply: number | null;
}

export interface TreasuryGroupWire {
  readonly entityType: TreasuryEntityKind;
  readonly holderCount: number;
  readonly totalHoldings: number | null;
  readonly totalValueUsd: number | null;
  readonly pctOfTotalSupply: number | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
}

export interface TreasuriesWire {
  readonly coin: TreasuryCoinId;
  readonly symbol: "SOL" | "BTC" | "ETH";
  readonly totalHoldings: number | null;
  readonly totalValueUsd: number | null;
  readonly pctOfTotalSupply: number | null;
  readonly companies: TreasuryGroupWire;
  readonly governments: TreasuryGroupWire;
  readonly ledger: readonly TreasuryLedgerRowWire[];
  readonly source: "coingecko" | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
}

export interface TreasuriesPanelProps {
  readonly initialCoin?: TreasuryCoinId;
  readonly initialData?: TreasuriesWire | null;
  readonly fetchFn?: typeof fetch;
}

const COINS: readonly { readonly id: TreasuryCoinId; readonly label: string }[] = [
  { id: "solana", label: "SOL" },
  { id: "bitcoin", label: "BTC" },
  { id: "ethereum", label: "ETH" },
];

type EntityFilter = "all" | TreasuryEntityKind;

const ENTITY_FILTERS: readonly { readonly id: EntityFilter; readonly label: string }[] = [
  { id: "all", label: "All Entities" },
  { id: "companies", label: "Companies" },
  { id: "governments", label: "Governments" },
];

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

function formatHoldings(n: number | null, symbol: string): string {
  if (n === null || !Number.isFinite(n)) return DASH;
  return `${formatCompactCount(n)} ${symbol}`;
}

function formatSupplyPct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return DASH;
  return `${pct.toFixed(2)}%`;
}

/** Public Companies & Governments Treasury Holdings Desk on `/markets?tab=treasuries`. */
export function TreasuriesPanel({
  initialCoin = "solana",
  initialData,
  fetchFn = defaultFetch,
}: TreasuriesPanelProps) {
  const [coin, setCoin] = useState<TreasuryCoinId>(initialData?.coin ?? initialCoin);
  const [data, setData] = useState<TreasuriesWire | null>(initialData ?? null);
  const [loading, setLoading] = useState(initialData === undefined);
  const [entityFilter, setEntityFilter] = useState<EntityFilter>("all");

  useEffect(() => {
    if (initialData !== undefined && (initialData === null || coin === initialData.coin)) return;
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

  const rows = useMemo(() => {
    const list = data?.ledger ?? [];
    if (entityFilter === "all") return list;
    return list.filter((row) => row.entityType === entityFilter);
  }, [data, entityFilter]);

  const compHoldings = data?.companies.totalHoldings ?? 0;
  const govHoldings = data?.governments.totalHoldings ?? 0;
  const hasSplit = compHoldings + govHoldings > 0;
  const companyShare = hasSplit
    ? Math.round((compHoldings / (compHoldings + govHoldings)) * 100)
    : 0;
  const sym = data?.symbol ?? COINS.find((c) => c.id === coin)?.label ?? "SOL";
  const unavailable = !loading && (data === null || data.source === null);

  return (
    <section id="treasuries" className={styles["panel"]} aria-labelledby="treasuries-desk-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="treasuries-desk-heading" className={styles["title"]}>
            Public Treasuries Ledger
          </h2>
          <p className={styles["subtitle"]}>
            Disclosed corporate and sovereign treasury reserves for SOL, BTC, and ETH.
          </p>
        </div>
        <a
          href="https://www.coingecko.com/en/treasuries"
          target="_blank"
          rel="noopener noreferrer"
          className={styles["attribution"]}
        >
          Data provided by CoinGecko
        </a>
      </div>

      <div className={styles["controls"]}>
        <fieldset className={styles["btnGroup"]} aria-label="Select treasury asset">
          {COINS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={cx(styles["pillBtn"], coin === c.id && styles["pillBtnActive"])}
              aria-pressed={coin === c.id}
              onClick={() => setCoin(c.id)}
            >
              {c.label}
            </button>
          ))}
        </fieldset>
        <fieldset className={styles["btnGroup"]} aria-label="Filter entity type">
          {ENTITY_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={cx(styles["pillBtn"], entityFilter === f.id && styles["pillBtnActive"])}
              aria-pressed={entityFilter === f.id}
              onClick={() => setEntityFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </fieldset>
      </div>

      {data !== null && data.source !== null ? (
        <>
          <dl className={styles["kpiGrid"]}>
            <div className={styles["kpi"]}>
              <dt>Total Public Holdings</dt>
              <dd>{formatHoldings(data.totalHoldings, sym)}</dd>
              <dd className={styles["kpiNote"]}>
                {data.companies.holderCount} companies · {data.governments.holderCount} governments
              </dd>
            </div>
            <div className={styles["kpi"]}>
              <dt>Total Treasury Value</dt>
              <dd>{formatCompact(data.totalValueUsd)}</dd>
              <dd className={styles["kpiNote"]}>Combined current USD mark</dd>
            </div>
            <div className={styles["kpi"]}>
              <dt>% of Total Supply Locked</dt>
              <dd>{formatSupplyPct(data.pctOfTotalSupply)}</dd>
              <dd className={styles["kpiNote"]}>Publicly disclosed reserves</dd>
            </div>
          </dl>

          {hasSplit ? (
            <div className={styles["splitCard"]}>
              <div className={styles["splitMeta"]}>
                <span>
                  Companies: {formatHoldings(data.companies.totalHoldings, sym)} ({companyShare}%)
                </span>
                <span>
                  Governments: {formatHoldings(data.governments.totalHoldings, sym)} (
                  {100 - companyShare}%)
                </span>
              </div>
              <svg
                className={styles["splitBar"]}
                viewBox="0 0 100 8"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <rect
                  x={0}
                  y={0}
                  width={companyShare}
                  height={8}
                  className={styles["companiesFill"]}
                />
                <rect
                  x={companyShare}
                  y={0}
                  width={100 - companyShare}
                  height={8}
                  className={styles["governmentsFill"]}
                />
              </svg>
            </div>
          ) : null}
        </>
      ) : null}

      {loading ? (
        <SkeletonTable rows={5} label={`Loading ${sym} public treasury holdings…`} />
      ) : unavailable ? (
        <p className={styles["empty"]} role="status">
          Public treasury holdings for {sym} are temporarily unavailable
          {data?.reason ? ` (${data.reason})` : ""}. Missing figures are never synthesized.
        </p>
      ) : rows.length === 0 ? (
        <p className={styles["empty"]} role="status">
          No public treasury entities reported for this filter.
        </p>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th>#</th>
                <th>Entity</th>
                <th>Country</th>
                <th className={styles["num"]}>Holdings</th>
                <th className={styles["num"]}>Entry USD</th>
                <th className={styles["num"]}>Current USD</th>
                <th className={styles["num"]}>% Supply</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={`${row.entityType}-${row.name}`}>
                  <td>{idx + 1}</td>
                  <td>
                    <div className={styles["entityRow"]}>
                      <TreasuryEntityLogo
                        entityType={row.entityType}
                        name={row.name}
                        symbol={row.symbol}
                        country={row.country}
                        size={24}
                      />
                      <div className={styles["entityCell"]}>
                        <span className={styles["entityName"]}>{row.name}</span>
                        <span className={styles["entityMeta"]}>
                          <span className={styles["typeBadge"]}>
                            {row.entityType === "companies" ? "Company" : "Government"}
                          </span>
                          {row.symbol !== null ? <span>{row.symbol}</span> : null}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>{row.country ?? DASH}</td>
                  <td className={styles["num"]}>{formatHoldings(row.totalHoldings, sym)}</td>
                  <td className={styles["num"]}>{formatCompact(row.entryValueUsd)}</td>
                  <td className={styles["num"]}>{formatCompact(row.currentValueUsd)}</td>
                  <td className={styles["num"]}>{formatSupplyPct(row.pctOfTotalSupply)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
