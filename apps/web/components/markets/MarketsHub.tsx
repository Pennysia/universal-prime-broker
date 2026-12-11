"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { MarketIntelligenceWire, TokenUniverseWire } from "./intelligence-types";
import styles from "./MarketsHub.module.css";
import { MarketsMacroStrip } from "./MarketsMacroStrip";
import { MarketsMoversNews } from "./MarketsMoversNews";
import { MarketsUniverseTable } from "./MarketsUniverseTable";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface MarketsHubProps {
  readonly initialIntelligence?: MarketIntelligenceWire | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** `/markets` CoinGecko Market Intelligence Hub: macro, sentiment, movers, pools, universe & news. */
export function MarketsHub({
  initialIntelligence,
  initialUniverse,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsHubProps) {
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

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <div className={styles["titleGroup"]}>
            <h1>Markets &amp; intelligence</h1>
            {universe !== null ? (
              <span className={styles["countPill"]}>{universe.totalCount} Solana assets</span>
            ) : null}
          </div>
          <p className={styles["lede"]}>
            Global crypto macro, SOL community sentiment, top 24h movers, trending Solana DEX pools,
            live crypto news, and our expanded 200+ Solana ecosystem universe.
          </p>
        </div>

        <div className={styles["headerActions"]}>
          <nav className={styles["jumpNav"]} aria-label="Jump to section">
            <a href="#movers" className={styles["jumpLink"]}>
              Movers
            </a>
            <a href="#trending" className={styles["jumpLink"]}>
              Trending
            </a>
            <a href="#universe" className={styles["jumpLink"]}>
              Universe
            </a>
            <a href="#news" className={styles["jumpLink"]}>
              News
            </a>
          </nav>
          <button
            type="button"
            className={styles["ghostBtn"]}
            disabled={loading}
            onClick={() => void loadAll()}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </header>

      {error !== null ? (
        <p className={styles["warnBox"]} role="alert">
          {error}
        </p>
      ) : null}

      <MarketsMacroStrip intelligence={intelligence} loading={loading} />
      <MarketsUniverseTable universe={universe} loading={loading} />
      <MarketsMoversNews intelligence={intelligence} nowMs={effectiveNow} />

      <p className={styles["footNote"]}>
        Macro, sentiment, sectors, trending pools, ecosystem markets, and news powered by CoinGecko
        API. Missing values appear as — and are never synthesized.{" "}
        <Link href="/methodology">Methodology</Link> · <Link href="/perps">Solana Perps</Link>
      </p>
    </article>
  );
}
