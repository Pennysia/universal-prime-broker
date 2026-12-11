"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { type ReactNode, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import {
  type EnrichedToken,
  enrichTokens,
  formatCompact,
  formatUsd,
  type TokenMarketData,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { CompareChart } from "../visuals/CompareChart";
import styles from "./pages.module.css";

export const DEFAULT_COMPARE_SYMBOLS = ["SOL", "JUP", "RAY", "mSOL"] as const;
export const COMPARE_MAX = 4;

const DOT_CLASSES = ["dot0", "dot1", "dot2", "dot3"] as const;

/** Resolves a `?tokens=SOL,JUP` query param to 1..4 canonical reviewed token symbols. */
export function parseCompareSymbols(raw: string | string[] | undefined): string[] {
  const joined = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const parts = joined
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== "");

  const picked: string[] = [];
  for (const part of parts) {
    const match = REVIEWED_TOKENS.find((t) => t.symbol.toLowerCase() === part);
    if (match && !picked.includes(match.symbol)) {
      picked.push(match.symbol);
      if (picked.length >= COMPARE_MAX) break;
    }
  }
  return picked.length > 0 ? picked : [...DEFAULT_COMPARE_SYMBOLS];
}

function formatHighLow(high: number | null, low: number | null): string {
  if (high === null && low === null) return "—";
  return `${formatUsd(high)} / ${formatUsd(low)}`;
}

export interface CompareViewProps {
  readonly initialSymbols?: readonly string[];
  readonly initialMarket?: readonly TokenMarketData[];
}

export function CompareView({ initialSymbols, initialMarket }: CompareViewProps) {
  const [selected, setSelected] = useState<string[]>(() =>
    initialSymbols && initialSymbols.length > 0
      ? [...initialSymbols].slice(0, COMPARE_MAX)
      : [...DEFAULT_COMPARE_SYMBOLS],
  );

  const market = useResource("market", (api, signal) => api.market({ signal }));
  const marketRows = market.data?.tokens ?? initialMarket;

  const enriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const bySymbol = useMemo(() => new Map(enriched.map((t) => [t.symbol, t])), [enriched]);

  const picked = useMemo(
    () =>
      selected
        .map((sym) => bySymbol.get(sym))
        .filter((token): token is EnrichedToken => token !== undefined),
    [selected, bySymbol],
  );

  const toggleSymbol = (symbol: string) => {
    setSelected((prev) => {
      const exists = prev.includes(symbol);
      let next: string[];
      if (exists) {
        if (prev.length <= 1) return prev;
        next = prev.filter((s) => s !== symbol);
      } else {
        if (prev.length >= COMPARE_MAX) return prev;
        next = [...prev, symbol];
      }
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("tokens", next.join(","));
        window.history.replaceState(null, "", url);
      }
      return next;
    });
  };

  const rows: readonly { label: string; render: (token: EnrichedToken) => ReactNode }[] = [
    { label: "Price", render: (t) => formatUsd(t.priceUsd) },
    { label: "1h", render: (t) => <ChangeBadge value={t.change1hPct} variant="arrow" /> },
    { label: "24h", render: (t) => <ChangeBadge value={t.change24hPct} variant="arrow" /> },
    { label: "7d", render: (t) => <ChangeBadge value={t.change7dPct} variant="arrow" /> },
    { label: "24h Volume", render: (t) => formatCompact(t.volume24hUsd) },
    { label: "Market Cap", render: (t) => formatCompact(t.marketCapUsd) },
    { label: "24h High / Low", render: (t) => formatHighLow(t.high24hUsd, t.low24hUsd) },
    {
      label: "Program",
      render: (t) => (t.program === "token-2022" ? "Token-2022" : "SPL Token"),
    },
    {
      label: "Trade",
      render: (t) => (
        <Link href={tokenPath(t.symbol)} className={styles["actionLink"]}>
          Trade →
        </Link>
      ),
    },
  ];

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <h1>Compare tokens</h1>
          <p className={styles["lede"]}>
            Compare up to four reviewed Solana tokens side by side. Seven-day curves are rebased to
            100 so relative performance sits on one scale.
          </p>
        </div>
        <div className={styles["headerActions"]}>
          <Link href="/" className={styles["ghostLink"]}>
            Explore all tokens
          </Link>
        </div>
      </header>

      <section className={styles["chipBar"]} aria-label="Select tokens to compare">
        <div className={styles["chipBarHead"]}>
          <span className={styles["chipBarLabel"]}>Reviewed tokens</span>
          <span className={styles["countPill"]}>
            {selected.length} / {COMPARE_MAX} selected
          </span>
        </div>
        <div className={styles["chipList"]}>
          {enriched.map((token) => {
            const idx = selected.indexOf(token.symbol);
            const active = idx !== -1;
            const disabled =
              (!active && selected.length >= COMPARE_MAX) || (active && selected.length <= 1);
            const dotClass = active ? DOT_CLASSES[idx] : undefined;
            return (
              <button
                key={token.mint}
                type="button"
                className={cx(styles["chip"], active && styles["chipActive"])}
                aria-pressed={active}
                disabled={disabled}
                onClick={() => toggleSymbol(token.symbol)}
              >
                {dotClass ? (
                  <span className={cx(styles["dot"], styles[dotClass])} aria-hidden="true" />
                ) : null}
                <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={18} />
                <span>{token.symbol}</span>
              </button>
            );
          })}
        </div>
      </section>

      <CompareChart
        series={picked.map((token) => ({
          symbol: token.symbol,
          name: token.name,
          sparkline7d: token.sparkline7d,
        }))}
      />

      <div className={styles["tableWrap"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Metric</th>
              {picked.map((token, idx) => {
                const dotClass = DOT_CLASSES[idx] ?? "dot0";
                return (
                  <th key={token.mint} scope="col" className={styles["num"]}>
                    <Link href={tokenPath(token.symbol)} className={styles["colHeadToken"]}>
                      <span className={cx(styles["dot"], styles[dotClass])} aria-hidden="true" />
                      <TokenLogo
                        url={token.logoUrl}
                        mint={token.mint}
                        symbol={token.symbol}
                        size={20}
                      />
                      <span>{token.symbol}</span>
                    </Link>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {picked.map((token) => (
                  <td key={token.mint} className={styles["num"]}>
                    {row.render(token)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className={styles["footNote"]}>
        Market prices, volumes, and 7-day history: CoinGecko API. Missing figures are shown as — and
        never estimated.
      </p>
    </article>
  );
}
