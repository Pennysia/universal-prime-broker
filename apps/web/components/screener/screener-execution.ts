/**
 * Lazy execution reality loader for `ScreenerRiskDrawer`:
 * fetches `/api/v1/tokens/:mint/depth` ($1k / $10k executable impact + winning venue)
 * and `/api/v1/delivery` (live venue fill reliability). Memory-only cache; fails closed.
 */
import type { ProviderId } from "@upb/core/model/offer";
import { providerProfile } from "../../lib/providers/catalog";

export interface DepthTierWire {
  readonly sizeUsd: number;
  readonly outRaw: string | null;
  readonly impactBps: number | null;
  readonly provider: ProviderId | null;
  readonly available: boolean;
}

export interface TokenDepthWire {
  readonly mint: string;
  readonly quoteMint: string;
  readonly tiers: readonly DepthTierWire[];
  readonly observedAt: number;
  readonly source: string;
}

export interface DeliveryMetricsWire {
  readonly fillCount: number;
  readonly medianLandedVsQuotedBps: number | null;
  readonly p95LandedVsQuotedBps: number | null;
  readonly positiveSlippageRateBps: number | null;
  readonly beatQuoteRateBps: number | null;
  readonly positiveSlippageRate: number | null;
  readonly beatQuoteRate: number | null;
}

export interface DeliverySummaryWire {
  readonly global: DeliveryMetricsWire;
  readonly providers: Readonly<Record<string, DeliveryMetricsWire>>;
  readonly sinceMs: number | null;
}

export interface VenueDeliveryReliability {
  readonly fillCount: number;
  readonly beatQuoteRatePct: number | null;
  readonly medianLandedVsQuotedBps: number | null;
}

export interface ExecutionRealityData {
  readonly impact1kBps: number | null;
  readonly impact10kBps: number | null;
  readonly winningProvider: ProviderId | null;
  readonly winningVenueName: string | null;
  readonly depthReason: string | null;
  readonly delivery: VenueDeliveryReliability | null;
  readonly deliveryReason: string | null;
  readonly observedAt: number | null;
}

const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 64;
const execCache = new Map<
  string,
  { readonly expiresAt: number; readonly data: ExecutionRealityData }
>();

function finiteImpact(tier: DepthTierWire | undefined): number | null {
  if (!tier?.available || typeof tier.impactBps !== "number" || !Number.isFinite(tier.impactBps)) {
    return null;
  }
  return Math.round(tier.impactBps);
}

function parseBeatQuotePct(metrics: DeliveryMetricsWire): number | null {
  if (
    typeof metrics.beatQuoteRate === "number" &&
    Number.isFinite(metrics.beatQuoteRate) &&
    metrics.beatQuoteRate >= 0 &&
    metrics.beatQuoteRate <= 1
  ) {
    return Math.round(metrics.beatQuoteRate * 1000) / 10;
  }
  if (
    typeof metrics.beatQuoteRateBps === "number" &&
    Number.isInteger(metrics.beatQuoteRateBps) &&
    metrics.beatQuoteRateBps >= 0 &&
    metrics.beatQuoteRateBps <= 10_000
  ) {
    return Math.round(metrics.beatQuoteRateBps / 10) / 10;
  }
  return null;
}

/** Pure fail-closed assembly of depth impact + winning venue + delivery reliability. */
export function buildExecutionReality(
  depth: TokenDepthWire | null,
  depthError: string | null,
  deliverySummary: DeliverySummaryWire | null,
  deliveryError: string | null,
): ExecutionRealityData {
  const tiers = depth?.tiers ?? [];
  const tier1k = tiers.find((t) => t.sizeUsd === 1_000);
  const tier10k = tiers.find((t) => t.sizeUsd === 10_000);
  const impact1kBps = finiteImpact(tier1k);
  const impact10kBps = finiteImpact(tier10k);

  const winningTier =
    (tier1k?.available && tier1k.provider !== null ? tier1k : null) ??
    (tier10k?.available && tier10k.provider !== null ? tier10k : null) ??
    tiers.find((t) => t.available && t.provider !== null) ??
    null;
  const winningProvider = winningTier?.provider ?? null;
  const winningVenueName =
    winningProvider !== null ? (providerProfile(winningProvider)?.name ?? winningProvider) : null;

  let depthReason: string | null = null;
  if (depthError !== null) {
    depthReason = depthError;
  } else if (depth === null) {
    depthReason = "Depth quotes unavailable";
  } else if (impact1kBps === null && impact10kBps === null && winningProvider === null) {
    depthReason = "Unquoted across spot venues";
  }

  let delivery: VenueDeliveryReliability | null = null;
  let deliveryReason: string | null = null;
  if (deliveryError !== null) {
    deliveryReason = deliveryError;
  } else if (winningProvider === null) {
    deliveryReason = "No winning venue quoted";
  } else if (deliverySummary === null) {
    deliveryReason = "Delivery reliability unavailable";
  } else {
    const providerMetrics = Object.hasOwn(deliverySummary.providers, winningProvider)
      ? deliverySummary.providers[winningProvider]
      : undefined;
    if (providerMetrics === undefined || providerMetrics.fillCount <= 0) {
      deliveryReason = "No live fills recorded for venue";
    } else {
      const median =
        typeof providerMetrics.medianLandedVsQuotedBps === "number" &&
        Number.isFinite(providerMetrics.medianLandedVsQuotedBps)
          ? Math.trunc(providerMetrics.medianLandedVsQuotedBps)
          : null;
      delivery = {
        fillCount: providerMetrics.fillCount,
        beatQuoteRatePct: parseBeatQuotePct(providerMetrics),
        medianLandedVsQuotedBps: median,
      };
    }
  }

  return {
    impact1kBps,
    impact10kBps,
    winningProvider,
    winningVenueName,
    depthReason,
    delivery,
    deliveryReason,
    observedAt: typeof depth?.observedAt === "number" ? depth.observedAt : null,
  };
}

async function fetchJson<T>(
  url: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<{ readonly data: T | null; readonly error: string | null }> {
  try {
    const res = await fetchFn(url, {
      headers: { accept: "application/json" },
      ...(signal === undefined ? {} : { signal }),
    });
    if (!res.ok) return { data: null, error: `Unavailable (HTTP ${res.status})` };
    const body = (await res.json().catch(() => null)) as T | null;
    if (body === null || typeof body !== "object") {
      return { data: null, error: "Invalid response payload" };
    }
    return { data: body, error: null };
  } catch {
    return { data: null, error: "Request unreachable" };
  }
}

/** Lazily fetches executable depth + live venue delivery metrics in parallel. */
export async function fetchExecutionReality(
  mint: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<ExecutionRealityData> {
  const useCache = fetchFn === fetch;
  if (useCache) {
    const hit = execCache.get(mint);
    if (hit !== undefined && hit.expiresAt > Date.now()) return hit.data;
  }

  const [depthRes, deliveryRes] = await Promise.all([
    fetchJson<TokenDepthWire>(`/api/v1/tokens/${encodeURIComponent(mint)}/depth`, fetchFn, signal),
    fetchJson<DeliverySummaryWire>("/api/v1/delivery", fetchFn, signal),
  ]);

  const data = buildExecutionReality(
    depthRes.data,
    depthRes.error,
    deliveryRes.data,
    deliveryRes.error,
  );

  if (useCache && depthRes.error === null) {
    if (execCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = execCache.keys().next().value;
      if (oldest !== undefined) execCache.delete(oldest);
    }
    execCache.set(mint, { expiresAt: Date.now() + CACHE_TTL_MS, data });
  }
  return data;
}
