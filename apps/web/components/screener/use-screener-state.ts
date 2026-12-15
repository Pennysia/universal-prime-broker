"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import type { TokenUniverseWire } from "../markets/intelligence-types";
import {
  buildRiskCheckLogEntry,
  buildScreenLogEntries,
  countDecisionVerdicts,
  type DecisionLogEntry,
  evaluatePoolWithIntel,
} from "./decision-log";
import type { OnchainCategoriesApiResponse } from "./screener-coins-types";
import { SCREENER_PRESETS, type ScreenerPresetMeta } from "./screener-presets";
import {
  buildScreenerApiUrl,
  type PoolFilterState,
  type ScreenedPoolWire,
  type ScreenerApiResponse,
  type ScreenerMode,
  summarizeScreenedPools,
} from "./screener-types";
import {
  buildScreenerPageUrl,
  DEFAULT_VIEW_OPTIONS,
  type PoolViewOptions,
  parseScreenerUrlState,
  preparePoolRows,
} from "./screener-view";

const DEFAULT_PRESET = SCREENER_PRESETS[0] as ScreenerPresetMeta;
const MAX_LOG_ENTRIES = 120;

export interface UseScreenerStateArgs {
  readonly initialMode?: ScreenerMode;
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly fetchFn?: typeof fetch;
}

/** State, URL sync, fetching, alert drafting, and client view transforms for `/screener`. */
export function useScreenerState({
  initialMode = "pools",
  initialPools,
  initialUniverse,
  fetchFn = fetch,
}: UseScreenerStateArgs) {
  const [mode, setMode] = useState<ScreenerMode>(initialMode);
  const [filters, setFilters] = useState<PoolFilterState>(DEFAULT_PRESET.defaults);
  const [pools, setPools] = useState<readonly ScreenedPoolWire[]>(initialPools ?? []);
  const [poolsLoading, setPoolsLoading] = useState(initialPools === undefined);
  const [poolsReason, setPoolsReason] = useState<string | null>(null);
  const [poolsFallback, setPoolsFallback] = useState<"network_pools" | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(() =>
    initialPools && initialPools.length > 0 ? Date.now() : null,
  );
  const [viewOpts, setViewOpts] = useState<PoolViewOptions>(DEFAULT_VIEW_OPTIONS);
  const [decisionLog, setDecisionLog] = useState<readonly DecisionLogEntry[]>(() =>
    initialPools && initialPools.length > 0
      ? buildScreenLogEntries(initialPools, DEFAULT_PRESET.defaults.preset, Date.now())
      : [],
  );
  const [intelByMint, setIntelByMint] = useState<
    Readonly<Record<string, TokenIntelPayload | null>>
  >({});
  const [loggedRiskPools, setLoggedRiskPools] = useState<ReadonlySet<string>>(() => new Set());
  const [universe, setUniverse] = useState<TokenUniverseWire | null>(initialUniverse ?? null);
  const [uniLoading, setUniLoading] = useState(false);
  const activeCtrl = useRef<AbortController | null>(null);

  const fetchPoolList = useCallback(
    async (url: string, presetForLog: PoolFilterState["preset"] | null) => {
      activeCtrl.current?.abort();
      const ctrl = new AbortController();
      activeCtrl.current = ctrl;
      setPoolsLoading(true);
      setPoolsReason(null);
      setPoolsFallback(null);
      try {
        const res = await fetchFn(url, {
          headers: { accept: "application/json" },
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        const body = res.ok
          ? ((await res.json().catch(() => null)) as
              | (ScreenerApiResponse & Partial<OnchainCategoriesApiResponse>)
              | null)
          : null;
        if (ctrl.signal.aborted) return;
        if (body !== null && Array.isArray(body.pools)) {
          const stamp = typeof body.observedAt === "number" ? body.observedAt : Date.now();
          setPools(body.pools);
          setPoolsReason(body.reason);
          setPoolsFallback(body.fallback ?? null);
          setLastUpdatedAt(stamp);
          if (presetForLog !== null && body.pools.length > 0) {
            const entries = buildScreenLogEntries(body.pools, presetForLog, stamp);
            setDecisionLog((prev) =>
              [...prev.filter((e) => e.stage === "risk_check"), ...entries].slice(
                0,
                MAX_LOG_ENTRIES,
              ),
            );
          }
        } else {
          setPools([]);
          setPoolsReason(res.ok ? "bad_response" : `HTTP ${res.status}`);
        }
      } catch {
        if (!ctrl.signal.aborted) {
          setPools([]);
          setPoolsReason("unreachable");
        }
      } finally {
        if (!ctrl.signal.aborted) setPoolsLoading(false);
      }
    },
    [fetchFn],
  );

  const runPoolScreen = useCallback(
    (nextFilters: PoolFilterState) =>
      fetchPoolList(buildScreenerApiUrl(nextFilters), nextFilters.preset),
    [fetchPoolList],
  );

  const runCategoryPools = useCallback(
    (categoryId: string) =>
      fetchPoolList(
        `/api/v1/market/onchain-categories?categoryId=${encodeURIComponent(categoryId)}`,
        null,
      ),
    [fetchPoolList],
  );

  const syncUrl = useCallback((nextMode: ScreenerMode, nextFilters: PoolFilterState) => {
    if (typeof window === "undefined") return;
    const nextUrl = buildScreenerPageUrl(nextMode, nextFilters);
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  const handleRiskChecked = useCallback(
    (pool: ScreenedPoolWire, intel: TokenIntelPayload | null, evaluation: ScreenerEvaluation) => {
      const mint = pool.baseTokenMint;
      if (mint !== null) {
        setIntelByMint((prev) => (prev[mint] === intel ? prev : { ...prev, [mint]: intel }));
      }
      setLoggedRiskPools((prev) =>
        prev.has(pool.poolAddress) ? prev : new Set(prev).add(pool.poolAddress),
      );
      const entry = buildRiskCheckLogEntry(pool, filters.preset, evaluation, Date.now());
      setDecisionLog((prev) => [entry, ...prev].slice(0, MAX_LOG_ENTRIES));
    },
    [filters.preset],
  );

  const handleClearLog = useCallback(() => {
    setDecisionLog([]);
    setLoggedRiskPools(new Set());
  }, []);

  useEffect(() => {
    if (initialPools !== undefined) return;
    const parsed =
      typeof window !== "undefined" && window.location.search.length > 1
        ? parseScreenerUrlState(window.location.search)
        : null;
    const bootFilters = parsed ? parsed.filters : DEFAULT_PRESET.defaults;
    if (parsed) {
      setMode(parsed.mode);
      setFilters(parsed.filters);
    }
    void runPoolScreen(bootFilters);
    return () => activeCtrl.current?.abort();
  }, [initialPools, runPoolScreen]);

  useEffect(() => {
    if (universe !== null || initialUniverse !== undefined) return;
    if (initialPools !== undefined && mode !== "tokens") return;
    const ctrl = new AbortController();
    setUniLoading(true);
    void fetchFn("/api/v1/tokens/universe?limit=1000", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<TokenUniverseWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && Array.isArray(body.tokens)) setUniverse(body);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setUniLoading(false);
      });
    return () => ctrl.abort();
  }, [mode, universe, initialUniverse, initialPools, fetchFn]);

  const universeByMint = useMemo(
    () => new Map((universe?.tokens ?? []).map((t) => [t.mint, t] as const)),
    [universe],
  );

  const evaluatedPools = useMemo(
    () =>
      pools.map((pool) => ({
        pool,
        evaluation: evaluatePoolWithIntel(
          pool,
          pool.baseTokenMint !== null ? (intelByMint[pool.baseTokenMint] ?? null) : null,
        ),
      })),
    [pools, intelByMint],
  );
  const visibleRows = useMemo(
    () => preparePoolRows(evaluatedPools, viewOpts),
    [evaluatedPools, viewOpts],
  );
  const summary = useMemo(() => summarizeScreenedPools(pools), [pools]);
  const verdictCounts = useMemo(() => countDecisionVerdicts(evaluatedPools), [evaluatedPools]);

  const applyAndFetch = useCallback(
    (nextFilters: PoolFilterState) => {
      setActiveCategoryId(null);
      setFilters(nextFilters);
      syncUrl(mode, nextFilters);
      void runPoolScreen(nextFilters);
    },
    [mode, runPoolScreen, syncUrl],
  );

  const selectCategory = useCallback(
    (categoryId: string | null) => {
      setActiveCategoryId(categoryId);
      if (categoryId === null) void runPoolScreen(filters);
      else void runCategoryPools(categoryId);
    },
    [filters, runCategoryPools, runPoolScreen],
  );

  const selectPreset = useCallback(
    (preset: ScreenerPresetMeta) => {
      setViewOpts((prev) => ({
        ...prev,
        sortKey: preset.recommendedSort?.sortKey ?? "default",
        sortDir: preset.recommendedSort?.sortDir ?? "desc",
      }));
      applyAndFetch(preset.defaults);
    },
    [applyAndFetch],
  );

  const selectMode = useCallback(
    (nextMode: ScreenerMode) => {
      setMode(nextMode);
      syncUrl(nextMode, filters);
    },
    [filters, syncUrl],
  );

  return {
    mode,
    selectMode,
    filters,
    setFilters,
    applyAndFetch,
    selectPreset,
    refreshPools: () =>
      activeCategoryId !== null
        ? void runCategoryPools(activeCategoryId)
        : void runPoolScreen(filters),
    pools,
    visibleRows,
    poolsLoading,
    poolsReason,
    poolsFallback,
    activeCategoryId,
    selectCategory,
    lastUpdatedAt,
    viewOpts,
    setViewOpts,
    decisionLog,
    handleClearLog,
    intelByMint,
    loggedRiskPools,
    handleRiskChecked,
    universe,
    universeByMint,
    uniLoading,
    summary,
    verdictCounts,
  };
}
