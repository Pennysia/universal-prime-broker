"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TokenMarketData } from "../../lib/market/catalog";
import { AiInsightsRail } from "./AiInsightsRail";
import {
  buildHealthUrl,
  type HealthMapMetric,
  type HealthMapPeriod,
  type HealthSectorRow,
  isHealthWire,
  type MarketHealthScope,
  type MarketHealthWire,
} from "./health-types";
import { MacroRegimeChart } from "./MacroRegimeChart";
import { MarketHealthMovers } from "./MarketHealthMovers";
import { MarketHealthSectors } from "./MarketHealthSectors";
import { MarketHealthSideRail } from "./MarketHealthSideRail";
import styles from "./MarketHealthTerminal.module.css";
import { MarketHealthTopBar } from "./MarketHealthTopBar";
import { MarketHealthTreemap } from "./MarketHealthTreemap";
import { isMacroRegimeWire, type MacroRegimeWire } from "./macro-regime-types";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const SUBMARKET_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VALID_SCOPES: Readonly<Record<string, MarketHealthScope>> = {
  global: "global",
  solana: "solana",
  rwa: "rwa",
};

/** Parses validated `?scope=global|solana|rwa` and `?submarket=<slug>` deep-link query params. */
export function parseHealthParamsFromSearch(search: string): {
  readonly scope: MarketHealthScope | null;
  readonly submarket: string | null;
} {
  const params = new URLSearchParams(search);
  const rawScope = params.get("scope")?.trim().toLowerCase() ?? "";
  const scope = VALID_SCOPES[rawScope] ?? null;
  const rawSub = params.get("submarket")?.trim().toLowerCase() ?? "";
  const submarket = SUBMARKET_SLUG_RE.test(rawSub) ? rawSub : null;
  return { scope, submarket };
}

export interface MarketHealthTerminalProps {
  readonly initialHealth?: MarketHealthWire | null;
  readonly initialMacroRegime?: MacroRegimeWire | null;
  readonly initialBalances?: WalletBalances | null;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly onSeeAllUniverse?: (() => void) | undefined;
  readonly fetchFn?: typeof fetch;
}

/**
 * 4-Level Market Health Terminal (Market -> Industry -> Submarket -> Token):
 * live CoinGecko benchmarks, diverging sector bars, breadth, squarified SVG market map,
 * wallet holdings, signal watchlist, and Gainers / Losers / Most active cards.
 */
export function MarketHealthTerminal({
  initialHealth,
  initialMacroRegime,
  initialBalances,
  initialMarket,
  onSeeAllUniverse,
  fetchFn = defaultFetch,
}: MarketHealthTerminalProps) {
  const [scope, setScope] = useState<MarketHealthScope>(initialHealth?.scope ?? "solana");
  const [industry, setIndustry] = useState<string | null>(initialHealth?.industry ?? null);
  const [submarket, setSubmarket] = useState<string | null>(initialHealth?.submarket ?? null);
  const [metric, setMetric] = useState<HealthMapMetric>("marketCap");
  const [period, setPeriod] = useState<HealthMapPeriod>("24h");

  const [health, setHealth] = useState<MarketHealthWire | null>(initialHealth ?? null);
  const [macroRegime, setMacroRegime] = useState<MacroRegimeWire | null>(
    initialMacroRegime ?? null,
  );
  const [macroLoading, setMacroLoading] = useState(
    initialMacroRegime === undefined && initialHealth === undefined,
  );
  const [loading, setLoading] = useState(initialHealth === undefined);
  const [error, setError] = useState<string | null>(null);
  const [urlReady, setUrlReady] = useState(initialHealth !== undefined);

  const cacheRef = useRef<Map<string, MarketHealthWire>>(new Map());
  const skipInitialRef = useRef(initialHealth !== undefined);

  useEffect(() => {
    if (urlReady) return;
    if (typeof window !== "undefined") {
      const parsed = parseHealthParamsFromSearch(window.location.search);
      if (parsed.scope !== null) setScope(parsed.scope);
      if (parsed.submarket !== null) setSubmarket(parsed.submarket);
    }
    setUrlReady(true);
  }, [urlReady]);

  const loadHealth = useCallback(
    async (
      nextScope: MarketHealthScope,
      nextIndustry: string | null,
      nextSubmarket: string | null,
      signal?: AbortSignal,
    ) => {
      const url = buildHealthUrl({
        scope: nextScope,
        industry: nextIndustry,
        submarket: nextSubmarket,
      });
      const cached = cacheRef.current.get(url);
      if (cached !== undefined) {
        setHealth(cached);
        setLoading(false);
        setError(null);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const init: RequestInit =
          signal === undefined
            ? { headers: { accept: "application/json" } }
            : { headers: { accept: "application/json" }, signal };
        const res = await fetchFn(url, init);
        if (signal?.aborted) return;
        const body = (await res.json().catch(() => null)) as unknown;
        if (res.ok && isHealthWire(body)) {
          cacheRef.current.set(url, body);
          setHealth(body);
        } else {
          setError("Market health feed is temporarily unavailable.");
        }
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setError("Could not reach the market health endpoint.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [fetchFn],
  );

  useEffect(() => {
    if (!urlReady) return;
    if (skipInitialRef.current) {
      skipInitialRef.current = false;
      return;
    }
    const ctrl = new AbortController();
    void loadHealth(scope, industry, submarket, ctrl.signal);
    return () => ctrl.abort();
  }, [urlReady, scope, industry, submarket, loadHealth]);

  useEffect(() => {
    if (initialMacroRegime !== undefined) return;
    const ctrl = new AbortController();
    setMacroLoading(true);
    void fetchFn("/api/v1/market/macro-regime", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json().catch(() => null) as Promise<unknown>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && isMacroRegimeWire(body)) setMacroRegime(body);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setMacroLoading(false);
      });
    return () => ctrl.abort();
  }, [fetchFn, initialMacroRegime]);

  const handleSelectScope = (nextScope: MarketHealthScope) => {
    setScope(nextScope);
    setIndustry(null);
    setSubmarket(null);
  };

  const handleSelectIndustry = (nextIndustry: string | null) => {
    setIndustry(nextIndustry);
    setSubmarket(null);
  };

  const handleToggleSubmarket = (sector: HealthSectorRow) => {
    if (submarket === sector.id) {
      setSubmarket(null);
    } else {
      setIndustry(sector.industryId);
      setSubmarket(sector.id);
    }
  };

  const handleSelectMapSubmarket = (submarketId: string) => {
    if (submarket === submarketId) {
      setSubmarket(null);
      return;
    }
    const matched = health?.sectors.find((s) => s.id === submarketId);
    if (matched !== undefined) {
      setIndustry(matched.industryId);
    }
    setSubmarket(submarketId);
  };

  const handleClearSubmarket = () => {
    setSubmarket(null);
  };

  return (
    <section id="health" className={styles["terminal"]} aria-label="Market Health Terminal">
      <MarketHealthTopBar
        scope={scope}
        industry={industry}
        submarket={submarket}
        submarketName={health?.submarketName ?? null}
        industries={health?.industries ?? []}
        benchmarks={health?.benchmarks ?? []}
        loading={loading}
        onSelectScope={handleSelectScope}
        onSelectIndustry={handleSelectIndustry}
        onClearSubmarket={handleClearSubmarket}
      />

      {error !== null ? (
        <p className={styles["errorBanner"]} role="alert">
          {error}
        </p>
      ) : null}

      <div className={styles["mainGrid"]}>
        <MarketHealthSectors
          sectors={health?.sectors ?? []}
          breadth={health?.breadth ?? null}
          activeSubmarket={submarket}
          loading={loading}
          onToggleSubmarket={handleToggleSubmarket}
        />

        <MarketHealthTreemap
          groups={health?.mapGroups ?? []}
          sectors={health?.sectors ?? []}
          metric={metric}
          period={period}
          activeSubmarket={submarket}
          activeSubmarketName={health?.submarketName ?? null}
          loading={loading}
          onMetricChange={setMetric}
          onPeriodChange={setPeriod}
          onSelectSubmarket={handleSelectMapSubmarket}
          onClearSubmarket={handleClearSubmarket}
        />

        <MarketHealthSideRail
          watchlist={health?.watchlist ?? []}
          loading={loading}
          fetchFn={fetchFn}
          {...(initialBalances === undefined ? {} : { initialBalances })}
          {...(initialMarket === undefined ? {} : { initialMarket })}
        />
      </div>

      <div className={styles["macroInsightsGrid"]}>
        <MacroRegimeChart regime={macroRegime} loading={macroLoading} />
        <AiInsightsRail
          items={macroRegime?.insights.items ?? []}
          reason={macroRegime?.insights.reason ?? null}
          loading={macroLoading}
          nowMs={macroRegime?.observedAt ?? health?.observedAt ?? 0}
          variant="rail"
          maxItems={3}
        />
      </div>

      <MarketHealthMovers
        scope={health?.scope ?? scope}
        submarketName={health?.submarketName ?? null}
        gainers={health?.gainers ?? []}
        losers={health?.losers ?? []}
        mostActive={health?.mostActive ?? []}
        loading={loading}
        onSeeAllUniverse={onSeeAllUniverse}
      />
    </section>
  );
}
