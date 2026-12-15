/**
 * Client-side memory-only single-flight fetcher for `GET /api/v1/tokens/:mint/lp-events`
 * plus pure fail-closed alert formatter shared by `TokenLpRadar` and `PreTradeAlertsStrip`.
 */
import { DASH, MINUS } from "@upb/core/format";
import { formatCompact } from "../../lib/market/catalog";
import type { TokenIntelAlert } from "../../lib/market/token-intel";

export interface TokenLpEventWire {
  readonly id: string;
  readonly kind: "add" | "remove";
  readonly blockTimestamp: number | null;
  readonly txHash: string | null;
  readonly txFromAddress: string | null;
  readonly baseTokenAmount: string | null;
  readonly quoteTokenAmount: string | null;
  readonly volumeUsd: number | null;
}

export interface LargestLpRemovalWire {
  readonly id: string;
  readonly txHash: string | null;
  readonly volumeUsd: number;
  readonly blockTimestamp: number | null;
  readonly ageMs: number | null;
}

export interface TokenLpSummaryWire {
  readonly windowMs: number;
  readonly addCount24h: number | null;
  readonly removeCount24h: number | null;
  readonly addedUsd24h: number | null;
  readonly removedUsd24h: number | null;
  readonly netFlowUsd24h: number | null;
  readonly largestRemoval24h: LargestLpRemovalWire | null;
  readonly significantDrain: boolean;
}

export interface TokenLpPayload {
  readonly mint: string;
  readonly poolAddress: string | null;
  readonly events: readonly TokenLpEventWire[];
  readonly summary: TokenLpSummaryWire;
  readonly source: "coingecko" | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
}

const LP_CLIENT_TTL_MS = 120_000;
const lpCache = new Map<string, { value: TokenLpPayload; expiresAt: number }>();
const lpInflight = new Map<string, Promise<TokenLpPayload | null>>();

export function clearTokenLpCache(): void {
  lpCache.clear();
  lpInflight.clear();
}

/** Memory-only single-flight cached fetch for `/api/v1/tokens/:mint/lp-events`; never caches errors. */
export function fetchTokenLpCached(
  mint: string,
  fetchFn: typeof fetch = fetch,
): Promise<TokenLpPayload | null> {
  const norm = mint.trim();
  if (norm.length === 0) return Promise.resolve(null);
  const now = Date.now();
  const cached = lpCache.get(norm);
  if (cached !== undefined && cached.expiresAt > now) {
    return Promise.resolve(cached.value);
  }
  const pending = lpInflight.get(norm);
  if (pending !== undefined) return pending;

  const url = `/api/v1/tokens/${encodeURIComponent(norm)}/lp-events`;
  const task = fetchFn(url, { headers: { accept: "application/json" } })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as TokenLpPayload | null;
      if (body === null || typeof body.mint !== "string") return null;
      if (body.reason === null) {
        lpCache.set(norm, { value: body, expiresAt: Date.now() + LP_CLIENT_TTL_MS });
      }
      return body;
    })
    .catch(() => null)
    .finally(() => {
      lpInflight.delete(norm);
    });

  lpInflight.set(norm, task);
  return task;
}

/** Formats signed compact USD flow (`+$120K`, `-$420K`, `$0`, or `—` when absent). */
export function formatSignedUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  if (value === 0) return "$0";
  const mag = formatCompact(Math.abs(value));
  if (mag === DASH) return DASH;
  return value < 0 ? `${MINUS}${mag}` : `+${mag}`;
}

/** Formats short relative age (`45s ago`, `12m ago`, `3h ago`) or `null` when unavailable. */
export function formatShortAge(ageMs: number | null | undefined): string | null {
  if (ageMs === null || ageMs === undefined || !Number.isFinite(ageMs) || ageMs < 0) return null;
  if (ageMs < 60_000) return `${Math.max(1, Math.round(ageMs / 1000))}s ago`;
  if (ageMs < 3_600_000) return `${Math.round(ageMs / 60_000)}m ago`;
  const hours = Math.round(ageMs / 3_600_000);
  return `${hours}h ago`;
}

/**
 * Builds a pre-trade danger alert when a significant LP removal (>= $50k in 24h) is observed.
 * Fails closed to `null` when LP telemetry is unavailable, degraded, or below threshold.
 */
export function buildLpDrainAlert(
  lp: TokenLpPayload | null | undefined,
  nowMs?: number,
): TokenIntelAlert | null {
  if (!lp || lp.reason !== null || !lp.summary.significantDrain) return null;
  const largest = lp.summary.largestRemoval24h;
  const removed24h = lp.summary.removedUsd24h;
  const headlineUsd = largest !== null ? largest.volumeUsd : removed24h;
  if (headlineUsd === null || !Number.isFinite(headlineUsd) || headlineUsd <= 0) return null;

  const amountLabel = formatCompact(headlineUsd);
  const derivedAgeMs =
    largest !== null
      ? largest.ageMs !== null
        ? largest.ageMs
        : largest.blockTimestamp !== null && nowMs !== undefined
          ? Math.max(0, nowMs - largest.blockTimestamp)
          : null
      : null;
  const ageSuffix = formatShortAge(derivedAgeMs);
  const title =
    ageSuffix !== null
      ? `${MINUS}${amountLabel} LP removed ${ageSuffix}`
      : `${MINUS}${amountLabel} LP removed in last 24h`;

  const netLabel = formatSignedUsd(lp.summary.netFlowUsd24h);
  const removeCount = lp.summary.removeCount24h;
  const countPart =
    removeCount !== null && removeCount > 0
      ? `${removeCount} ${removeCount === 1 ? "removal" : "removals"} in 24h`
      : "Recent primary pool liquidity withdrawal";

  return {
    code: "lp_drain_24h",
    severity: "danger",
    title,
    detail: `${countPart} · Net 24h LP flow ${netLabel}. Verify pool depth before signing.`,
  };
}
