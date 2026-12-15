"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import type { MarketIntelligenceWire } from "./intelligence-types";
import styles from "./MarketsHub.module.css";
import { MarketsNewsSection } from "./MarketsNewsSection";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const MAX_PUBLISHER_FILTERS = 6;

export interface NewsScreenProps {
  readonly initialIntelligence?: MarketIntelligenceWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** Standalone editorial CoinGecko Crypto Newsroom page (`/news`). */
export function NewsScreen({
  initialIntelligence,
  nowMs,
  fetchFn = defaultFetch,
}: NewsScreenProps) {
  const [intelligence, setIntelligence] = useState<MarketIntelligenceWire | null>(
    initialIntelligence ?? null,
  );
  const [loading, setLoading] = useState(initialIntelligence === undefined);
  const [error, setError] = useState<string | null>(null);
  const [publisher, setPublisher] = useState<string>("all");

  const loadNews = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const init: RequestInit =
          signal === undefined
            ? { headers: { accept: "application/json" } }
            : { headers: { accept: "application/json" }, signal };
        const res = await fetchFn("/api/v1/market/intelligence", init);
        if (signal?.aborted) return;
        const body = (await res.json().catch(() => null)) as MarketIntelligenceWire | null;
        if (res.ok && body !== null && Array.isArray(body.news)) {
          setIntelligence(body);
        } else {
          setError("Live news feed is temporarily unavailable.");
        }
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setError("Could not reach the news feed right now.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [fetchFn],
  );

  useEffect(() => {
    if (initialIntelligence !== undefined) return;
    const ctrl = new AbortController();
    void loadNews(ctrl.signal);
    return () => ctrl.abort();
  }, [initialIntelligence, loadNews]);

  const allNews = intelligence?.news ?? [];

  const publishers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allNews) {
      const name = item.sourceName?.trim();
      if (!name) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, MAX_PUBLISHER_FILTERS)
      .map(([name]) => name);
  }, [allNews]);

  const filteredNews = useMemo(
    () =>
      publisher === "all"
        ? allNews
        : allNews.filter((item) => (item.sourceName?.trim() ?? "") === publisher),
    [allNews, publisher],
  );

  const effectiveNow = nowMs ?? intelligence?.observedAt ?? 0;

  return (
    <article className={styles["page"]}>
      <h1 className={styles["srOnly"]}>Crypto news</h1>

      <div className={styles["newsPageHead"]}>
        <Link href="/explore?tab=markets" className={styles["backMarketLink"]}>
          ← Back to Market
        </Link>

        {publishers.length > 1 ? (
          <nav className={styles["publisherBar"]} aria-label="Filter news by publisher">
            <button
              type="button"
              aria-pressed={publisher === "all"}
              className={cx(
                styles["publisherBtn"],
                publisher === "all" && styles["publisherBtnActive"],
              )}
              onClick={() => setPublisher("all")}
            >
              All
            </button>
            {publishers.map((name) => {
              const active = publisher === name;
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles["publisherBtn"], active && styles["publisherBtnActive"])}
                  onClick={() => setPublisher(name)}
                >
                  {name}
                </button>
              );
            })}
          </nav>
        ) : null}
      </div>

      {error !== null ? (
        <p className={styles["warnBox"]} role="alert">
          {error}
        </p>
      ) : null}

      {loading && allNews.length === 0 ? (
        <p className={styles["emptyBox"]} role="status">
          Loading latest crypto news…
        </p>
      ) : (
        <MarketsNewsSection news={filteredNews} nowMs={effectiveNow} showEmpty />
      )}

      <p className={styles["footNote"]}>
        News curated by CoinGecko API. Headlines link directly to their original publishers.{" "}
        <Link href="/explore?tab=markets">Market Data</Link> ·{" "}
        <Link href="/methodology">Methodology</Link>
      </p>
    </article>
  );
}
