"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import type { MarketHealthWire } from "./health-types";
import type { MarketIntelligenceWire, TokenUniverseWire } from "./intelligence-types";
import { MarketHealthTerminal } from "./MarketHealthTerminal";
import styles from "./MarketsHub.module.css";
import { MarketsNewsSection } from "./MarketsNewsSection";
import { TrendingPoolsCard } from "./MarketsTrendingPools";
import { MarketsUniverseTable } from "./MarketsUniverseTable";

export type MarketsSectionId = "overview" | "universe" | "pools" | "news";

const MARKETS_SECTIONS: readonly { readonly id: MarketsSectionId; readonly label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "universe", label: "Universe" },
  { id: "pools", label: "DEX Pools" },
  { id: "news", label: "News" },
];

const VALID_SECTIONS: Readonly<Record<string, MarketsSectionId>> = {
  overview: "overview",
  universe: "universe",
  pools: "pools",
  news: "news",
};

const HASH_TO_SECTION: Readonly<Record<string, MarketsSectionId>> = {
  "#overview": "overview",
  "#health": "overview",
  "#universe": "universe",
  "#pools": "pools",
  "#trending": "pools",
  "#movers": "overview",
  "#news": "news",
};

/** Parses `?tab=...` or `#universe`/`#pools`/`#trending`/`#news` anchor links into a section id. */
export function parseMarketsSectionFromUrl(search: string, hash: string): MarketsSectionId | null {
  const rawTab = new URLSearchParams(search).get("tab")?.trim().toLowerCase() ?? "";
  const fromQuery = VALID_SECTIONS[rawTab];
  if (fromQuery !== undefined) return fromQuery;
  return HASH_TO_SECTION[hash.trim().toLowerCase()] ?? null;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface MarketsHubProps {
  readonly initialHealth?: MarketHealthWire | null;
  readonly initialIntelligence?: MarketIntelligenceWire | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** `/markets` Scrollable Curated Overview (Health Map, Universe, DEX Pools, News) with scroll-spy tabs. */
export function MarketsHub({
  initialHealth,
  initialIntelligence,
  initialUniverse,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsHubProps) {
  const [activeSection, setActiveSection] = useState<MarketsSectionId>("overview");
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

  const scrollToSection = useCallback((id: MarketsSectionId) => {
    setActiveSection(id);
    if (typeof document === "undefined") return;
    const el = document.getElementById(id);
    if (el !== null) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const target = parseMarketsSectionFromUrl(window.location.search, window.location.hash);
    if (target !== null && target !== "overview") {
      scrollToSection(target);
    }
  }, [scrollToSection]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const elements = MARKETS_SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    if (elements.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const matched = VALID_SECTIONS[entry.target.id];
            if (matched !== undefined) setActiveSection(matched);
          }
        }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0 },
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, []);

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

  return (
    <article className={styles["page"]}>
      <h1 className={styles["srOnly"]}>Markets</h1>

      <nav className={styles["tabBar"]} aria-label="Market overview sections">
        {MARKETS_SECTIONS.map((item) => {
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "location" : undefined}
              className={cx(styles["tabBtn"], active && styles["tabBtnActive"])}
              onClick={() => scrollToSection(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      <div id="overview" className={styles["anchorSection"]}>
        <MarketHealthTerminal
          fetchFn={fetchFn}
          onSeeAllUniverse={() => scrollToSection("universe")}
          {...(resolvedInitialHealth === undefined ? {} : { initialHealth: resolvedInitialHealth })}
        />
      </div>

      {error !== null ? (
        <p className={styles["warnBox"]} role="alert">
          {error}
        </p>
      ) : null}

      <div className={styles["sectionsStack"]}>
        <MarketsUniverseTable universe={universe} loading={loading} previewLimit={10} />

        <section
          id="pools"
          className={cx(styles["section"], styles["anchorSection"])}
          aria-labelledby="pools-heading"
        >
          <div className={styles["sectionHead"]}>
            <h2 id="pools-heading">Solana DEX pools</h2>
            <span className={styles["sectionHint"]}>Live on-chain liquidity &amp; order flow</span>
          </div>
          <TrendingPoolsCard pools={intelligence?.trendingPools ?? []} previewLimit={6} />
        </section>

        <MarketsNewsSection
          news={intelligence?.news ?? []}
          nowMs={effectiveNow}
          previewCount={4}
          allNewsHref="/news"
          showEmpty
        />
      </div>

      <p className={styles["footNote"]}>
        Market health map, sectors, breadth, trending pools, ecosystem markets, and news powered by
        CoinGecko API. Missing values appear as — and are never synthesized.{" "}
        <Link href="/news">All news</Link> · <Link href="/methodology">Methodology</Link> ·{" "}
        <Link href="/perps">Solana Perps</Link>
      </p>
    </article>
  );
}
