"use client";

import { useEffect, useState } from "react";
import type { HeroIntelligenceData } from "../../components/home/HeroIntelCards";

const INTEL_CACHE_MS = 60_000;

let cachedIntel: { readonly data: HeroIntelligenceData; readonly fetchedAt: number } | null = null;
let intelInFlight: Promise<HeroIntelligenceData | null> | null = null;

function isIntelPayload(value: unknown): value is HeroIntelligenceData {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  return Array.isArray(rec["gainers"]) && Array.isArray(rec["news"]);
}

/** Shared 60s in-memory loader for `/api/v1/market/intelligence` with in-flight deduplication. */
export function loadMarketIntelligence(): Promise<HeroIntelligenceData | null> {
  if (cachedIntel !== null && Date.now() - cachedIntel.fetchedAt < INTEL_CACHE_MS) {
    return Promise.resolve(cachedIntel.data);
  }
  if (intelInFlight !== null) return intelInFlight;
  intelInFlight = fetch("/api/v1/market/intelligence", {
    headers: { accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body: unknown = await res.json();
      if (!isIntelPayload(body)) return null;
      cachedIntel = { data: body, fetchedAt: Date.now() };
      return body;
    })
    .catch(() => null)
    .finally(() => {
      intelInFlight = null;
    });
  return intelInFlight;
}

/** React hook sharing the single cached `/api/v1/market/intelligence` snapshot across the app. */
export function useMarketIntelligence(
  initialData?: HeroIntelligenceData | null,
): HeroIntelligenceData | null {
  // Always initialize from SSR-consistent initialData ?? null so hydration never
  // diverges from the server; warm cachedIntel populates immediately in useEffect.
  const [data, setData] = useState<HeroIntelligenceData | null>(initialData ?? null);

  useEffect(() => {
    if (initialData !== undefined) return;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    const run = () => {
      void loadMarketIntelligence().then((next) => {
        if (!active) return;
        if (next !== null) {
          setData(next);
          return;
        }
        if (attempts < 3) {
          attempts += 1;
          retryTimer = setTimeout(run, attempts * 2_000);
        }
      });
    };
    run();
    return () => {
      active = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, [initialData]);

  return data;
}
