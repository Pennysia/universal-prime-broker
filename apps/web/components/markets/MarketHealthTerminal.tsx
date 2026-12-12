"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TokenMarketData } from "../../lib/market/catalog";
import {
  buildHealthUrl,
  type HealthMapMetric,
  type HealthMapPeriod,
  type HealthSectorRow,
  isHealthWire,
  type MarketHealthScope,
  type MarketHealthWire,
} from "./health-types";
import { MarketHealthMovers } from "./MarketHealthMovers";
import { MarketHealthSectors } from "./MarketHealthSectors";
import { MarketHealthSideRail } from "./MarketHealthSideRail";
import styles from "./MarketHealthTerminal.module.css";
import { MarketHealthTopBar } from "./MarketHealthTopBar";
import { MarketHealthTreemap } from "./MarketHealthTreemap";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface MarketHealthTerminalProps {
  readonly initialHealth?: MarketHealthWire | null;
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
  initialBalances,
  initialMarket,
  onSeeAllUniverse,
  fetchFn = defaultFetch,
}: MarketHealthTerminalProps) {
  const [scope, setScope] = useState<MarketHealthScope>(initialHealth?.scope ?? "global");
  const [industry, setIndustry] = useState<string | null>(initialHealth?.industry ?? null);
  const [submarket, setSubmarket] = useState<string | null>(initialHealth?.submarket ?? null);
  const [metric, setMetric] = useState<HealthMapMetric>("marketCap");
  const [period, setPeriod] = useState<HealthMapPeriod>("24h");

  const [health, setHealth] = useState<MarketHealthWire | null>(initialHealth ?? null);
  const [loading, setLoading] = useState(initialHealth === undefined);
  const [error, setError] = useState<string | null>(null);

  const cacheRef = useRef<Map<string, MarketHealthWire>>(new Map());
  const skipInitialRef = useRef(initialHealth !== undefined);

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
    if (skipInitialRef.current) {
      skipInitialRef.current = false;
      return;
    }
    const ctrl = new AbortController();
    void loadHealth(scope, industry, submarket, ctrl.signal);
    return () => ctrl.abort();
  }, [scope, industry, submarket, loadHealth]);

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

      <MarketHealthMovers
        gainers={health?.gainers ?? []}
        losers={health?.losers ?? []}
        mostActive={health?.mostActive ?? []}
        loading={loading}
        onSeeAllUniverse={onSeeAllUniverse}
      />
    </section>
  );
}
