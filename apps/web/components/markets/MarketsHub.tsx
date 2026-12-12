"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import type { MarketHealthWire } from "./health-types";
import type { MarketIntelligenceWire, TokenUniverseWire } from "./intelligence-types";
import { MarketHealthTerminal } from "./MarketHealthTerminal";
import styles from "./MarketsHub.module.css";
import { MarketsMacroStrip } from "./MarketsMacroStrip";
import { MarketsMoversNews } from "./MarketsMoversNews";
import { MarketsNewsSection } from "./MarketsNewsSection";
import { MarketsUniverseTable } from "./MarketsUniverseTable";

export type MarketsTab = "overview" | "universe" | "pools" | "news";

const MARKETS_TABS: readonly { readonly id: MarketsTab; readonly label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "universe", label: "Universe" },
  { id: "pools", label: "DEX Pools" },
  { id: "news", label: "News" },
];

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface MarketsHubProps {
  readonly initialTab?: MarketsTab;
  readonly initialHealth?: MarketHealthWire | null;
  readonly initialIntelligence?: MarketIntelligenceWire | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** `/markets` Market Health Terminal & tabbed CoinGecko Intelligence Hub. */
export function MarketsHub({
  initialTab = "overview",
  initialHealth,
  initialIntelligence,
  initialUniverse,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsHubProps) {
  const [tab, setTab] = useState<MarketsTab>(initialTab);
  const [intelligence, setIntelligence] = useState<MarketIntelligenceWire | null>(
    initialIntelligence ?? null,
  );
  const [universe, setUniverse] = useState<TokenUniverseWire | null>(initialUniverse ?? null);
  const [loading, setLoading] = useState(
    initialIntelligence === undefined && initialUniverse === undefined,
  );
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      const init: RequestInit =
        signal === undefined
          ? { headers: { accept: "application/json" } }
          : { headers: { accept: "application/json" }, signal };
      try {
        const [intelRes, uniRes] = await Promise.all([
          fetchFn("/api/v1/market/intelligence", init).catch(() => null),
          fetchFn("/api/v1/tokens/universe?limit=250", init).catch(() => null),
        ]);
        if (signal?.aborted) return;

        let loadedAny = false;
        if (intelRes?.ok) {
          const body = (await intelRes.json().catch(() => null)) as MarketIntelligenceWire | null;
          if (body !== null && "observedAt" in body) {
            setIntelligence(body);
            loadedAny = true;
          }
        }
        if (uniRes?.ok) {
          const body = (await uniRes.json().catch(() => null)) as TokenUniverseWire | null;
          if (body !== null && Array.isArray(body.tokens)) {
            setUniverse(body);
            loadedAny = true;
          }
        }
        if (!loadedAny) {
          setError("Live market intelligence feeds are temporarily unavailable.");
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [fetchFn],
  );

  useEffect(() => {
    if (initialIntelligence !== undefined || initialUniverse !== undefined) return;
    const ctrl = new AbortController();
    void loadAll(ctrl.signal);
    return () => ctrl.abort();
  }, [initialIntelligence, initialUniverse, loadAll]);

  const effectiveNow = nowMs ?? intelligence?.observedAt ?? universe?.observedAt ?? 0;
  const resolvedInitialHealth =
    initialHealth !== undefined
      ? initialHealth
      : initialIntelligence !== undefined || initialUniverse !== undefined
        ? null
        : undefined;

  const poolsIntelligence = intelligence === null ? null : { ...intelligence, news: [] };

  return (
    <article className={styles["page"]}>
      <h1 className={styles["srOnly"]}>Markets</h1>

      <div className={styles["tabBar"]} role="tablist" aria-label="Markets sections">
        {MARKETS_TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              id={`markets-tab-${item.id}`}
              role="tab"
              aria-selected={active}
              aria-controls={`markets-panel-${item.id}`}
              className={cx(styles["tabBtn"], active && styles["tabBtnActive"])}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === "overview" ? (
        <div id="markets-panel-overview" role="tabpanel" aria-labelledby="markets-tab-overview">
          <MarketHealthTerminal
            fetchFn={fetchFn}
            onSeeAllUniverse={() => setTab("universe")}
            {...(resolvedInitialHealth === undefined
              ? {}
              : { initialHealth: resolvedInitialHealth })}
          />
        </div>
      ) : tab === "universe" ? (
        <div
          id="markets-panel-universe"
          role="tabpanel"
          aria-labelledby="markets-tab-universe"
          className={styles["tabPanelStack"]}
        >
          {error !== null ? (
            <p className={styles["warnBox"]} role="alert">
              {error}
            </p>
          ) : null}
          <MarketsMacroStrip intelligence={intelligence} loading={loading} />
          <MarketsUniverseTable universe={universe} loading={loading} />
        </div>
      ) : tab === "pools" ? (
        <div
          id="markets-panel-pools"
          role="tabpanel"
          aria-labelledby="markets-tab-pools"
          className={styles["tabPanelStack"]}
        >
          {error !== null ? (
            <p className={styles["warnBox"]} role="alert">
              {error}
            </p>
          ) : null}
          <MarketsMoversNews intelligence={poolsIntelligence} nowMs={effectiveNow} />
        </div>
      ) : (
        <div id="markets-panel-news" role="tabpanel" aria-labelledby="markets-tab-news">
          <MarketsNewsSection news={intelligence?.news ?? []} nowMs={effectiveNow} showEmpty />
        </div>
      )}

      <p className={styles["footNote"]}>
        Market health map, sectors, breadth, trending pools, ecosystem markets, and news powered by
        CoinGecko API. Missing values appear as — and are never synthesized.{" "}
        <Link href="/methodology">Methodology</Link> · <Link href="/perps">Solana Perps</Link>
      </p>
    </article>
  );
}
