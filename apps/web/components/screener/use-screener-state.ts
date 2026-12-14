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
import {
  buildScreenerApiUrl,
  type PoolFilterState,
  SCREENER_PRESETS,
  type ScreenedPoolWire,
  type ScreenerApiResponse,
  type ScreenerMode,
  type ScreenerPresetMeta,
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
  readonly controlledMode?: ScreenerMode;
  readonly basePath?: "/screener" | "/explore";
  readonly onLogCountChange?: (count: number) => void;
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly fetchFn?: typeof fetch;
}

/** State, URL sync, fetching, and client view transforms for `/screener` and embedded `/explore`. */
export function useScreenerState({
  initialMode = "pools",
  controlledMode,
  basePath = "/screener",
  onLogCountChange,
  initialPools,
  initialUniverse,
  fetchFn = fetch,
}: UseScreenerStateArgs) {
  const [internalMode, setInternalMode] = useState<ScreenerMode>(controlledMode ?? initialMode);
  const mode = controlledMode ?? internalMode;
  const [filters, setFilters] = useState<PoolFilterState>(DEFAULT_PRESET.defaults);
  const [pools, setPools] = useState<readonly ScreenedPoolWire[]>(initialPools ?? []);
  const [poolsLoading, setPoolsLoading] = useState(
    initialPools === undefined && (controlledMode ?? initialMode) === "pools",
  );
  const [poolsReason, setPoolsReason] = useState<string | null>(null);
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
  const poolsLoadedRef = useRef(initialPools !== undefined);
  const bootFiltersRef = useRef<PoolFilterState | null>(null);

  const runPoolScreen = useCallback(
    async (nextFilters: PoolFilterState) => {
      activeCtrl.current?.abort();
      const ctrl = new AbortController();
      activeCtrl.current = ctrl;
      setPoolsLoading(true);
      setPoolsReason(null);
      try {
        const res = await fetchFn(buildScreenerApiUrl(nextFilters), {
          headers: { accept: "application/json" },
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (!res.ok) {
          setPools([]);
          setPoolsReason(`HTTP ${res.status}`);
          return;
        }
        const body = (await res.json().catch(() => null)) as ScreenerApiResponse | null;
        if (ctrl.signal.aborted) return;
        if (body !== null && Array.isArray(body.pools)) {
          const stamp = typeof body.observedAt === "number" ? body.observedAt : Date.now();
          setPools(body.pools);
          setPoolsReason(body.reason);
          setLastUpdatedAt(stamp);
          if (body.pools.length > 0) {
            const entries = buildScreenLogEntries(body.pools, nextFilters.preset, stamp);
            setDecisionLog((prev) =>
              [...prev.filter((e) => e.stage === "risk_check"), ...entries].slice(
                0,
                MAX_LOG_ENTRIES,
              ),
            );
          }
        } else {
          setPools([]);
          setPoolsReason("bad_response");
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

  const syncUrl = useCallback(
    (nextMode: ScreenerMode, nextFilters: PoolFilterState) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildScreenerPageUrl(nextMode, nextFilters, basePath);
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [basePath],
  );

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
    onLogCountChange?.(decisionLog.length);
  }, [decisionLog.length, onLogCountChange]);

  useEffect(() => {
    if (initialPools !== undefined) return;
    if (bootFiltersRef.current === null) {
      const parsed =
        typeof window !== "undefined" && window.location.search.length > 1
          ? parseScreenerUrlState(window.location.search)
          : null;
      bootFiltersRef.current = parsed ? parsed.filters : DEFAULT_PRESET.defaults;
      if (parsed) {
        if (controlledMode === undefined) setInternalMode(parsed.mode);
        setFilters(parsed.filters);
      }
    }
    if (mode === "pools" && !poolsLoadedRef.current) {
      poolsLoadedRef.current = true;
      void runPoolScreen(bootFiltersRef.current);
    }
  }, [initialPools, controlledMode, mode, runPoolScreen]);

  useEffect(() => () => activeCtrl.current?.abort(), []);

  useEffect(() => {
    if (mode !== "tokens" || universe !== null || initialUniverse !== undefined) return;
    const ctrl = new AbortController();
    setUniLoading(true);
    void fetchFn("/api/v1/tokens/universe?limit=250", {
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
  }, [mode, universe, initialUniverse, fetchFn]);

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
      setFilters(nextFilters);
      syncUrl(mode, nextFilters);
      void runPoolScreen(nextFilters);
    },
    [mode, runPoolScreen, syncUrl],
  );

  const selectMode = useCallback(
    (nextMode: ScreenerMode) => {
      setInternalMode(nextMode);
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
    refreshPools: () => void runPoolScreen(filters),
    pools,
    visibleRows,
    poolsLoading,
    poolsReason,
    lastUpdatedAt,
    viewOpts,
    setViewOpts,
    decisionLog,
    handleClearLog,
    intelByMint,
    loggedRiskPools,
    handleRiskChecked,
    universe,
    uniLoading,
    summary,
    verdictCounts,
  };
}
