"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import type { MarketCalendarWire } from "./calendar-model";
import { DeepPoolsPanel } from "./DeepPoolsPanel";
import type { MarketHealthWire } from "./health-types";
import type { MarketIntelligenceWire, TokenUniverseWire } from "./intelligence-types";
import { MarketHealthTerminal } from "./MarketHealthTerminal";
import { MarketsCalendarSection } from "./MarketsCalendarSection";
import { MarketsDiscoverStrip } from "./MarketsDiscoverStrip";
import styles from "./MarketsHub.module.css";
import { MarketsNewsSection } from "./MarketsNewsSection";
import { TrendingPoolsCard } from "./MarketsTrendingPools";
import { MarketsUniverseTable } from "./MarketsUniverseTable";
import type { LaunchpadToken, NewTokensResponse } from "./types";

export type MarketsSectionId = "overview" | "discover" | "universe" | "pools" | "calendar" | "news";

const MARKETS_SECTIONS: readonly { readonly id: MarketsSectionId; readonly label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "discover", label: "Discover" },
  { id: "universe", label: "Universe" },
  { id: "pools", label: "DEX Pools" },
  { id: "calendar", label: "Calendar" },
  { id: "news", label: "News" },
];

const VALID_SECTIONS: Readonly<Record<string, MarketsSectionId>> = {
  overview: "overview",
  discover: "discover",
  universe: "universe",
  pools: "pools",
  calendar: "calendar",
  news: "news",
};

const HASH_TO_SECTION: Readonly<Record<string, MarketsSectionId>> = {
  "#overview": "overview",
  "#health": "overview",
  "#discover": "discover",
  "#universe": "universe",
  "#pools": "pools",
  "#calendar": "calendar",
  "#events": "calendar",
  "#trending": "discover",
  "#movers": "overview",
  "#news": "news",
};

/** Parses `?tab=...` or `#discover`/`#universe`/`#pools`/`#news` anchor links into a section id. */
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
  readonly initialNewTokens?: readonly LaunchpadToken[] | null;
  readonly initialCalendar?: MarketCalendarWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** `/markets` Scrollable Curated Overview (Health Map, Discover, Universe, DEX Pools, Calendar, News). */
export function MarketsHub({
  initialHealth,
  initialIntelligence,
  initialUniverse,
  initialNewTokens,
  initialCalendar,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsHubProps) {
  const [activeSection, setActiveSection] = useState<MarketsSectionId>("overview");
  const [intelligence, setIntelligence] = useState<MarketIntelligenceWire | null>(
    initialIntelligence ?? null,
  );
  const [universe, setUniverse] = useState<TokenUniverseWire | null>(initialUniverse ?? null);
  const [newTokens, setNewTokens] = useState<readonly LaunchpadToken[] | null>(
    initialNewTokens ?? null,
  );
  const [loading, setLoading] = useState(
    initialIntelligence === undefined && initialUniverse === undefined,
  );
  const [loadingNew, setLoadingNew] = useState(
    initialNewTokens === undefined &&
      initialIntelligence === undefined &&
      initialUniverse === undefined,
  );
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadingNew(true);
      setError(null);
      const init: RequestInit =
        signal === undefined
          ? { headers: { accept: "application/json" } }
          : { headers: { accept: "application/json" }, signal };
      try {
        const [intelRes, uniRes, newRes] = await Promise.all([
          fetchFn("/api/v1/market/intelligence", init).catch(() => null),
          fetchFn("/api/v1/tokens/universe?limit=250", init).catch(() => null),
          fetchFn("/api/v1/new-tokens?filter=all", init).catch(() => null),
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
        if (newRes?.ok) {
          const body = (await newRes.json().catch(() => null)) as NewTokensResponse | null;
          if (body !== null && Array.isArray(body.tokens)) {
            setNewTokens(body.tokens);
          }
        }
        if (!loadedAny) {
          setError("Live market intelligence feeds are temporarily unavailable.");
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setLoadingNew(false);
        }
      }
    },
    [fetchFn],
  );

  const scrollToSection = useCallback((id: MarketsSectionId) => {
    setActiveSection(id);
    if (typeof document === "undefined") return;
    const el = document.getElementById(id);
    if (el !== null) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const target = parseMarketsSectionFromUrl(window.location.search, window.location.hash);
    if (target !== null && target !== "overview") scrollToSection(target);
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
        <MarketsDiscoverStrip
          universe={universe}
          newTokens={newTokens}
          loadingUniverse={loading}
          loadingNew={loadingNew}
          nowMs={effectiveNow}
        />

        <MarketsUniverseTable universe={universe} loading={loading} previewLimit={10} />

        <section
          id="pools"
          className={cx(styles["section"], styles["anchorSection"])}
          aria-labelledby="pools-heading"
        >
          <div className={styles["sectionHead"]}>
            <h2 id="pools-heading">Solana DEX pools</h2>
            <span className={styles["sectionHint"]}>
              Live on-chain liquidity &amp; order flow ·{" "}
              <Link href="/screener">Open Trading Screener →</Link>
            </span>
          </div>
          <TrendingPoolsCard pools={intelligence?.trendingPools ?? []} previewLimit={6} />
          <DeepPoolsPanel fetchFn={fetchFn} />
        </section>

        <MarketsCalendarSection
          nowMs={effectiveNow}
          fetchFn={fetchFn}
          {...(initialCalendar !== undefined
            ? { initialCalendar }
            : initialIntelligence !== undefined || initialUniverse !== undefined
              ? { initialCalendar: null }
              : {})}
        />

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
        <Link href="/screener">Trading Screener</Link> · <Link href="/news">All news</Link> ·{" "}
        <Link href="/methodology">Methodology</Link> · <Link href="/perps">Solana Perps</Link>
      </p>
    </article>
  );
}
