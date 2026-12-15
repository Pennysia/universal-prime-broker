"use client";

import { useEffect, useState } from "react";

export type SupplySegmentTone = "circulating" | "locked" | "unissued";

export interface SupplyAllocationSegment {
  readonly id: SupplySegmentTone;
  readonly label: string;
  readonly amount: number;
  readonly pct: number;
}

export interface NonCirculatingWalletWire {
  readonly address: string;
  readonly label: string;
  readonly blockchain: string | null;
  readonly balance: number | null;
  readonly pctOfTotal: number | null;
}

export interface TokenomicsWire {
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly maxSupply: number | null;
  readonly outstandingSupply: number | null;
  readonly nonCirculatingSupply: number | null;
  readonly lastUpdated: string | null;
  readonly segments: readonly SupplyAllocationSegment[];
  readonly wallets: readonly NonCirculatingWalletWire[];
  readonly source: "coingecko" | null;
}

export interface ImmunefiRewardTierWire {
  readonly severity: string;
  readonly assetType: string | null;
  readonly maxRewardUsd: number | null;
  readonly fixedRewardUsd: number | null;
}

export interface ImmunefiBountyWire {
  readonly project: string;
  readonly slug: string;
  readonly url: string;
  readonly maxBountyUsd: number;
  readonly rewards: readonly ImmunefiRewardTierWire[];
  readonly ecosystem: readonly string[];
  readonly isPaused: boolean;
  readonly kyc: boolean;
  readonly assetsCount: number;
  readonly updatedDate: string | null;
}

export interface RugCheckRiskWire {
  readonly name: string;
  readonly description: string | null;
  readonly level: "danger" | "warn" | "info";
  readonly score: number;
}

export interface RugCheckSummaryWire {
  readonly score: number | null;
  readonly scoreNormalised: number | null;
  readonly lpLockedPct: number | null;
  readonly risks: readonly RugCheckRiskWire[];
}

export interface FinancialsChartPointWire {
  readonly ts: number;
  readonly feesUsd: number | null;
  readonly revenueUsd: number | null;
}

export interface FinancialsWire {
  readonly protocolName: string;
  readonly slug: string;
  readonly category: string | null;
  readonly fees24hUsd: number | null;
  readonly feesChange1dPct: number | null;
  readonly fees7dUsd: number | null;
  readonly fees30dUsd: number | null;
  readonly revenue24hUsd: number | null;
  readonly revenueChange1dPct: number | null;
  readonly revenue7dUsd: number | null;
  readonly revenue30dUsd: number | null;
  readonly series: readonly FinancialsChartPointWire[];
  readonly source: "defillama";
}

export interface TokenFundamentalsWire {
  readonly mint: string | null;
  readonly symbol: string;
  readonly name: string;
  readonly coingeckoId: string | null;
  readonly tokenomics: TokenomicsWire;
  readonly security: {
    readonly immunefi: ImmunefiBountyWire | null;
    readonly rugcheck: RugCheckSummaryWire | null;
  };
  readonly financials: FinancialsWire | null;
  readonly observedAt: number;
}

const CACHE_TTL_MS = 5 * 60_000;
const cache = new Map<string, { data: TokenFundamentalsWire; at: number }>();
const inflight = new Map<string, Promise<TokenFundamentalsWire | null>>();

/** Shared single-flight 5-minute memory cache for `GET /api/v1/tokens/:key/fundamentals`. */
export function fetchTokenFundamentalsCached(
  key: string,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): Promise<TokenFundamentalsWire | null> {
  const norm = key.trim();
  if (norm.length === 0) return Promise.resolve(null);
  const cacheKey = norm.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached !== undefined && Date.now() - cached.at < CACHE_TTL_MS) {
    return Promise.resolve(cached.data);
  }
  const existing = inflight.get(cacheKey);
  if (existing !== undefined) return existing;

  const req = fetchFn(`/api/v1/tokens/${encodeURIComponent(norm)}/fundamentals`, {
    headers: { accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json()) as TokenFundamentalsWire | null;
      if (body === null || typeof body !== "object" || !("tokenomics" in body)) return null;
      cache.set(cacheKey, { data: body, at: Date.now() });
      return body;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(cacheKey);
    });
  inflight.set(cacheKey, req);
  return req;
}

/** Shared hook so Tokenomics, Security, and Financials tabs issue one combined fundamentals request. */
export function useTokenFundamentals(
  tokenKey: string,
  initial?: TokenFundamentalsWire | null,
): { readonly data: TokenFundamentalsWire | null; readonly loading: boolean } {
  const [data, setData] = useState<TokenFundamentalsWire | null>(initial ?? null);
  const [loading, setLoading] = useState(initial === undefined);

  useEffect(() => {
    if (initial !== undefined) {
      setData(initial);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void fetchTokenFundamentalsCached(tokenKey).then((res) => {
      if (!active) return;
      setData(res);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [tokenKey, initial]);

  return { data, loading };
}

export type FinancialsRangeId = "1M" | "3M" | "6M" | "1Y" | "Max";

export const FINANCIALS_RANGES: readonly {
  readonly id: FinancialsRangeId;
  readonly days: number | null;
}[] = [
  { id: "1M", days: 30 },
  { id: "3M", days: 90 },
  { id: "6M", days: 180 },
  { id: "1Y", days: 365 },
  { id: "Max", days: null },
];

export function formatUtcShortDate(ts: number): string {
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function formatUtcFullDate(ts: number): string {
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function buildFinancialsPolyline(
  points: readonly FinancialsChartPointWire[],
  pick: (pt: FinancialsChartPointWire) => number | null,
  maxVal: number,
  box: { padLeft: number; padTop: number; plotW: number; plotH: number },
): string {
  if (points.length < 2 || maxVal <= 0) return "";
  const coords: string[] = [];
  const span = Math.max(1, points.length - 1);
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (pt === undefined) continue;
    const v = pick(pt);
    if (v === null) continue;
    const x = box.padLeft + (i / span) * box.plotW;
    const y = box.padTop + box.plotH - (v / maxVal) * box.plotH;
    coords.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return coords.join(" ");
}
