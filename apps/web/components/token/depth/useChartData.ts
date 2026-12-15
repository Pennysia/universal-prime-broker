"use client";

/**
 * Memory-cached range loader + hover/focus preloader and `localStorage` overlay state hook
 * for `MultiRangeChart`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_OVERLAYS,
  OVERLAY_STORAGE_KEY,
  OVERLAYS,
  type OverlayId,
  PRICE_STORAGE_KEY,
  parseStoredOverlays,
  parseStoredPrice,
  type ToggleId,
} from "./chart-overlays";
import type { CandlePoint, ChartEngine, ChartMode, ChartRange, TokenChartResponse } from "./types";

export const CHART_ENGINE_STORAGE_KEY = "upb.chart.engine";

export function parseStoredEngine(raw: string | null): ChartEngine {
  if (raw === "tradingview" || raw === "geckoterminal") return raw;
  return "pennysia";
}

const CACHE_TTL_MS: Readonly<Record<ChartRange, number>> = {
  "1H": 60_000,
  "1D": 3 * 60_000,
  "1W": 5 * 60_000,
  "1M": 10 * 60_000,
  "1Y": 15 * 60_000,
  ALL: 15 * 60_000,
};

/** Builds the canonical plotting series: CoinGecko `priceSeries` in Dot mode, OHLCV in Candles. */
export function buildPlotCandles(
  data: TokenChartResponse | null,
  mode: ChartMode,
  currentPriceUsd: number | null,
): readonly CandlePoint[] {
  if (data === null) return [];
  if (mode === "candles") return data.candles;

  const base: CandlePoint[] =
    data.priceSeries && data.priceSeries.length >= 2
      ? data.priceSeries.map((pt) => ({ t: pt.t, o: pt.p, h: pt.p, l: pt.p, c: pt.p, v: null }))
      : [...data.candles];

  const last = base[base.length - 1];
  if (
    last !== undefined &&
    currentPriceUsd !== null &&
    Number.isFinite(currentPriceUsd) &&
    currentPriceUsd > 0 &&
    Math.abs(currentPriceUsd - last.c) / Math.max(last.c, 1e-12) < 0.5
  ) {
    const now = Date.now();
    if (now > last.t) {
      base.push({
        t: now,
        o: last.c,
        h: Math.max(last.c, currentPriceUsd),
        l: Math.min(last.c, currentPriceUsd),
        c: currentPriceUsd,
        v: null,
      });
    } else {
      base[base.length - 1] = { ...last, c: currentPriceUsd };
    }
  }
  return base;
}

export function useChartData(
  mint: string,
  range: ChartRange,
  initialData: TokenChartResponse | null,
) {
  const cacheRef = useRef<Map<string, { readonly at: number; readonly data: TokenChartResponse }>>(
    new Map(
      initialData !== null
        ? [[`${mint}:${initialData.range}`, { at: Date.now(), data: initialData }]]
        : [],
    ),
  );
  const [activeData, setActiveData] = useState<TokenChartResponse | null>(() =>
    initialData !== null && initialData.range === range ? initialData : null,
  );
  const [loading, setLoading] = useState<boolean>(activeData === null);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const fetchRange = useCallback(
    async (target: ChartRange, signal?: AbortSignal): Promise<TokenChartResponse> => {
      const key = `${mint}:${target}`;
      const hit = cacheRef.current.get(key);
      if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS[target]) return hit.data;
      const url = `/api/v1/tokens/${encodeURIComponent(mint)}/chart?range=${encodeURIComponent(target)}`;
      const res = await fetch(url, {
        ...(signal ? { signal } : {}),
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as TokenChartResponse;
      cacheRef.current.set(key, { at: Date.now(), data: payload });
      return payload;
    },
    [mint],
  );

  const previewRange = useCallback(
    (target: ChartRange) => {
      if (target === range) return;
      const hit = cacheRef.current.get(`${mint}:${target}`);
      if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS[target]) return;
      void fetchRange(target).catch(() => undefined);
    },
    [mint, range, fetchRange],
  );

  useEffect(() => {
    const key = `${mint}:${range}`;
    const hit = cacheRef.current.get(key);
    if (retryNonce === 0 && hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS[range]) {
      setActiveData(hit.data);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    if (retryNonce > 0) cacheRef.current.delete(key);
    void fetchRange(range, controller.signal)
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
  }, [mint, range, retryNonce, fetchRange]);

  const retry = useCallback(() => setRetryNonce((n) => n + 1), []);
  const resetRetry = useCallback(() => setRetryNonce(0), []);

  return { activeData, loading, error, previewRange, retry, resetRetry };
}

function readStorage(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable; preference applies for this session only.
  }
}

export function useChartOverlayPrefs() {
  const [priceOn, setPriceOn] = useState<boolean>(true);
  const [activeOverlays, setActiveOverlays] = useState<OverlayId[]>(() => [...DEFAULT_OVERLAYS]);

  useEffect(() => {
    setPriceOn(parseStoredPrice(readStorage(PRICE_STORAGE_KEY)));
    setActiveOverlays(parseStoredOverlays(readStorage(OVERLAY_STORAGE_KEY)));
  }, []);

  const toggle = useCallback((id: ToggleId, checked: boolean) => {
    if (id === "price") {
      setPriceOn(checked);
      writeStorage(PRICE_STORAGE_KEY, checked ? "1" : "0");
      return;
    }
    setActiveOverlays((prev) => {
      const next = OVERLAYS.filter((o) => (o.id === id ? checked : prev.includes(o.id))).map(
        (o) => o.id,
      );
      writeStorage(OVERLAY_STORAGE_KEY, next.join(","));
      return next;
    });
  }, []);

  return { priceOn, activeOverlays, toggle };
}

export function useChartEnginePref(initial: ChartEngine = "pennysia") {
  const [engine, setEngineState] = useState<ChartEngine>(initial);

  useEffect(() => {
    const stored = readStorage(CHART_ENGINE_STORAGE_KEY);
    if (stored !== null) setEngineState(parseStoredEngine(stored));
  }, []);

  const setEngine = useCallback((next: ChartEngine) => {
    setEngineState(next);
    writeStorage(CHART_ENGINE_STORAGE_KEY, next);
  }, []);

  return { engine, setEngine };
}
