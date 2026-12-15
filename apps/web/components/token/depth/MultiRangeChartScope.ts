"use client";

/**
 * Scope-aware chart loader (`"pool"` vs `"all-pools"`) for `MultiRangeChart`:
 * appends `?scope=all-pools` when token-wide OHLCV is selected, caches strictly in memory
 * (<= 15 min per range), and exposes server-reported effective scope & fallback reason.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChartRange, TokenChartResponse } from "./types";

export type ChartScope = "pool" | "all-pools";

export interface ScopedTokenChartResponse extends TokenChartResponse {
  readonly scope?: ChartScope;
  readonly requestedScope?: ChartScope;
  readonly scopeFallbackReason?: string | null;
}

const SCOPE_CACHE_TTL_MS: Readonly<Record<ChartRange, number>> = {
  "1H": 60_000,
  "1D": 3 * 60_000,
  "1W": 5 * 60_000,
  "1M": 10 * 60_000,
  "1Y": 15 * 60_000,
  ALL: 15 * 60_000,
};

/** Builds the chart API URL with optional `&scope=all-pools`. */
export function buildScopedChartUrl(mint: string, range: ChartRange, scope: ChartScope): string {
  const base = `/api/v1/tokens/${encodeURIComponent(mint)}/chart?range=${encodeURIComponent(range)}`;
  return scope === "all-pools" ? `${base}&scope=all-pools` : base;
}

function cacheKeyOf(mint: string, range: ChartRange, scope: ChartScope): string {
  return `${mint}:${range}:${scope}`;
}

export function useScopedChartData(
  mint: string,
  range: ChartRange,
  scope: ChartScope,
  initialData: ScopedTokenChartResponse | null,
) {
  const initialScope: ChartScope = initialData?.requestedScope ?? initialData?.scope ?? "pool";
  const cacheRef = useRef<
    Map<string, { readonly at: number; readonly data: ScopedTokenChartResponse }>
  >(
    new Map(
      initialData !== null
        ? [
            [
              cacheKeyOf(mint, initialData.range, initialScope),
              { at: Date.now(), data: initialData },
            ],
          ]
        : [],
    ),
  );

  const [activeData, setActiveData] = useState<ScopedTokenChartResponse | null>(() =>
    initialData !== null && initialData.range === range && initialScope === scope
      ? initialData
      : null,
  );
  const [loading, setLoading] = useState<boolean>(activeData === null);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const fetchRange = useCallback(
    async (
      targetRange: ChartRange,
      targetScope: ChartScope,
      signal?: AbortSignal,
    ): Promise<ScopedTokenChartResponse> => {
      const key = cacheKeyOf(mint, targetRange, targetScope);
      const hit = cacheRef.current.get(key);
      if (hit !== undefined && Date.now() - hit.at < SCOPE_CACHE_TTL_MS[targetRange]) {
        return hit.data;
      }
      const res = await fetch(buildScopedChartUrl(mint, targetRange, targetScope), {
        ...(signal ? { signal } : {}),
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as ScopedTokenChartResponse;
      cacheRef.current.set(key, { at: Date.now(), data: payload });
      return payload;
    },
    [mint],
  );

  const previewRange = useCallback(
    (targetRange: ChartRange) => {
      if (targetRange === range) return;
      const hit = cacheRef.current.get(cacheKeyOf(mint, targetRange, scope));
      if (hit !== undefined && Date.now() - hit.at < SCOPE_CACHE_TTL_MS[targetRange]) return;
      void fetchRange(targetRange, scope).catch(() => undefined);
    },
    [mint, range, scope, fetchRange],
  );

  useEffect(() => {
    const key = cacheKeyOf(mint, range, scope);
    const hit = cacheRef.current.get(key);
    if (retryNonce === 0 && hit !== undefined && Date.now() - hit.at < SCOPE_CACHE_TTL_MS[range]) {
      setActiveData(hit.data);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    if (retryNonce > 0) cacheRef.current.delete(key);
    void fetchRange(range, scope, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setActiveData(payload);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Chart request failed");
        setLoading(false);
      });
    return () => controller.abort();
  }, [mint, range, scope, retryNonce, fetchRange]);

  const retry = useCallback(() => setRetryNonce((n) => n + 1), []);
  const resetRetry = useCallback(() => setRetryNonce(0), []);
  const effectiveScope: ChartScope = activeData?.scope ?? "pool";
  const scopeFallbackReason = activeData?.scopeFallbackReason ?? null;

  return {
    activeData,
    loading,
    error,
    effectiveScope,
    scopeFallbackReason,
    previewRange,
    retry,
    resetRetry,
  };
}
