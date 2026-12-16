"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { SkeletonTable } from "../ui/Skeleton";
import { ChangeBadge } from "../visuals/Change";
import styles from "./RwaDeskPanel.module.css";

export type RwaCategory = "equities" | "treasuries" | "commodities" | "other";

export interface RwaDeskMarketWire {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly category: RwaCategory;
  readonly assetClass: string | null;
  readonly issuer: string | null;
  readonly chain: string | null;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly change24hPct: number | null;
  readonly yieldPct: number | null;
  readonly tradableOnSolana: boolean;
  readonly solanaSymbol: string | null;
  readonly tradeHref: string | null;
}

export interface RwasWire {
  readonly markets: readonly RwaDeskMarketWire[];
  readonly summary: {
    readonly totalMarkets: number;
    readonly solanaTradableCount: number;
    readonly totalMarketCapUsd: number | null;
    readonly totalVolume24hUsd: number | null;
  };
  readonly source: "coingecko" | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
}

export interface RwaDeskPanelProps {
  readonly initialData?: RwasWire | null;
  readonly fetchFn?: typeof fetch;
}

type RwaFilter = "all" | "solana" | "equities" | "treasuries" | "commodities";

const FILTERS: readonly { readonly id: RwaFilter; readonly label: string }[] = [
  { id: "all", label: "All RWAs" },
  { id: "solana", label: "Trade on Solana" },
  { id: "equities", label: "Equities" },
  { id: "treasuries", label: "Treasuries & Yield" },
  { id: "commodities", label: "Commodities" },
];

const CATEGORY_LABEL: Readonly<Record<RwaCategory, string>> = {
  equities: "Equities",
  treasuries: "Treasuries",
  commodities: "Commodities",
  other: "RWA",
};

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Tokenized RWA Desk on `/markets?tab=rwa` with 1-click Trade on Solana links. */
export function RwaDeskPanel({ initialData, fetchFn = defaultFetch }: RwaDeskPanelProps) {
  const [data, setData] = useState<RwasWire | null>(initialData ?? null);
  const [loading, setLoading] = useState(initialData === undefined);
  const [filter, setFilter] = useState<RwaFilter>("all");

  useEffect(() => {
    if (initialData !== undefined) return;
    const ctrl = new AbortController();
    setLoading(true);
    void fetchFn("/api/v1/market/rwas", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<RwasWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && Array.isArray(body.markets)) {
          setData(body);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [initialData, fetchFn]);

  const rows = useMemo(() => {
    const list = data?.markets ?? [];
    if (filter === "all") return list;
    if (filter === "solana") return list.filter((m) => m.tradableOnSolana);
    return list.filter((m) => m.category === filter);
  }, [data, filter]);

  const unavailable = !loading && (data === null || data.source === null);

  return (
    <section id="rwa" className={styles["panel"]} aria-labelledby="rwa-desk-heading">
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id="rwa-desk-heading" className={styles["title"]}>
            Tokenized RWA Desk
          </h2>
          <p className={styles["subtitle"]}>
            Tokenized equities, U.S. Treasuries, and commodities with 1-click Solana spot routing
            for reviewed xStocks &amp; RWAs.
          </p>
        </div>
        <a
          href="https://www.coingecko.com/en/categories/real-world-assets-rwa"
          target="_blank"
          rel="noopener noreferrer"
          className={styles["attribution"]}
        >
          Data provided by CoinGecko
        </a>
      </div>

      {data !== null && data.source !== null ? (
        <dl className={styles["kpiGrid"]}>
          <div className={styles["kpi"]}>
            <dt>Tracked RWA Markets</dt>
            <dd>{data.summary.totalMarkets}</dd>
          </div>
          <div className={styles["kpi"]}>
            <dt>Tradable on Solana</dt>
            <dd>{data.summary.solanaTradableCount}</dd>
          </div>
          <div className={styles["kpi"]}>
            <dt>Total RWA Market Cap</dt>
            <dd>{formatCompact(data.summary.totalMarketCapUsd)}</dd>
          </div>
          <div className={styles["kpi"]}>
            <dt>24h RWA Volume</dt>
            <dd>{formatCompact(data.summary.totalVolume24hUsd)}</dd>
          </div>
        </dl>
      ) : null}

      <fieldset className={styles["filterRow"]} aria-label="Filter RWA category">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cx(styles["filterBtn"], filter === item.id && styles["filterBtnActive"])}
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </fieldset>

      {loading ? (
        <SkeletonTable rows={6} label="Loading tokenized RWA markets…" />
      ) : unavailable ? (
        <p className={styles["empty"]} role="status">
          Tokenized RWA markets are temporarily unavailable
          {data?.reason ? ` (${data.reason})` : ""}. Missing data is never synthesized.
        </p>
      ) : rows.length === 0 ? (
        <p className={styles["empty"]} role="status">
          No tokenized RWA markets match this filter right now.
        </p>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th>Asset</th>
                <th>Category</th>
                <th className={styles["num"]}>Price</th>
                <th className={styles["num"]}>24h %</th>
                <th className={styles["num"]}>Market Cap</th>
                <th className={styles["num"]}>24h Vol</th>
                <th className={styles["num"]}>Execution</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div className={styles["assetCell"]}>
                      {m.logoUrl !== null ? (
                        // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                        <img src={m.logoUrl} alt="" className={styles["logo"]} loading="lazy" />
                      ) : null}
                      <div className={styles["assetText"]}>
                        <span className={styles["symbol"]}>{m.solanaSymbol ?? m.symbol}</span>
                        <span className={styles["name"]}>
                          {m.name}
                          {m.issuer !== null ? ` · ${m.issuer}` : ""}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={styles["catBadge"]}>
                      {m.assetClass ?? CATEGORY_LABEL[m.category]}
                    </span>
                  </td>
                  <td className={styles["num"]}>{formatUsd(m.priceUsd)}</td>
                  <td className={styles["num"]}>
                    <ChangeBadge value={m.change24hPct} variant="arrow" />
                  </td>
                  <td className={styles["num"]}>{formatCompact(m.marketCapUsd)}</td>
                  <td className={styles["num"]}>{formatCompact(m.volume24hUsd)}</td>
                  <td className={styles["num"]}>
                    {m.tradableOnSolana && m.tradeHref !== null ? (
                      <Link href={m.tradeHref} className={styles["tradeLink"]}>
                        Trade on Solana →
                      </Link>
                    ) : (
                      <span className={styles["refOnly"]}>{m.chain ?? DASH}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
