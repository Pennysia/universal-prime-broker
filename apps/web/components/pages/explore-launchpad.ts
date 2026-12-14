/**
 * Pure adapters normalizing newly discovered Solana launchpad pools into the standard
 * `EnrichedToken` shape so `/explore` renders Newly Listed in the same grid/list design
 * while keeping full fail-closed safety-gate research embedded.
 */
import { parseDecimal } from "@upb/core/decimal";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { type EnrichedToken, tokenCategory } from "../../lib/market/catalog";
import { buildSafetyGateChecks } from "../markets/markets-model";
import type {
  ApiErrorEnvelope,
  LaunchpadToken,
  NewTokensResponse,
  TokenGateGrade,
} from "../markets/types";

/** Extracts a bigint-scaled (1e18) USD price for exact sorting of decimal-string launchpad prices. */
export function launchpadPriceScaled(token: EnrichedToken): bigint | null {
  const raw = token.launchpad?.priceUsd?.trim();
  if (raw === undefined || raw === "") return null;
  const parsed = parseDecimal(raw, 18, "truncate");
  return parsed.ok && parsed.value > 0n ? parsed.value : null;
}

/** Compares two launchpad tokens by bigint-scaled USD price, returning null if neither has one. */
export function compareLaunchpadPrices(
  a: EnrichedToken,
  b: EnrichedToken,
  dir: "asc" | "desc",
): number | null {
  const ab = launchpadPriceScaled(a);
  const bb = launchpadPriceScaled(b);
  if (ab === null && bb === null) return null;
  if (ab === null) return 1;
  if (bb === null) return -1;
  if (ab === bb) return a.symbol.localeCompare(b.symbol);
  return dir === "asc" ? (ab < bb ? -1 : 1) : ab > bb ? -1 : 1;
}

export const LAUNCHPAD_GATE_LABEL: Readonly<Record<TokenGateGrade, string>> = {
  pass: "Pass",
  caution: "Caution",
  reject: "Reject",
};

export const LAUNCHPAD_GATE_CLASS: Readonly<Record<TokenGateGrade, string>> = {
  pass: "gatePass",
  caution: "gateCaution",
  reject: "gateReject",
};

/** Loads newly discovered launchpad pools from `/api/v1/new-tokens` without throwing on error envelopes. */
export async function fetchLaunchpadTokens(
  signal?: AbortSignal,
): Promise<{ readonly tokens: readonly LaunchpadToken[] } | { readonly error: string }> {
  try {
    const res = await fetch("/api/v1/new-tokens?filter=all", {
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    const body = (await res.json().catch(() => null)) as
      | NewTokensResponse
      | ApiErrorEnvelope
      | null;
    if (!res.ok || body === null || !("tokens" in body)) {
      return {
        error:
          (body as ApiErrorEnvelope | null)?.error?.message ??
          "Unable to load newly discovered Solana pools right now.",
      };
    }
    return { tokens: body.tokens };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { error: "aborted" };
    }
    return { error: "Unable to reach the launchpad new-token feed." };
  }
}

/** Converts a newly discovered launchpad token into an EnrichedToken with attached safety research. */
export function launchpadToEnrichedToken(
  token: LaunchpadToken,
  reviewedByMint: ReadonlyMap<string, TokenInfo>,
): EnrichedToken {
  const reviewed = reviewedByMint.get(token.mint);
  const category = reviewed ? tokenCategory(reviewed.symbol) : "meme";
  return {
    mint: token.mint as Mint,
    symbol: token.symbol,
    name: token.name,
    decimals: reviewed?.decimals ?? 9,
    program: token.program === "token-2022" ? "token-2022" : "spl-token",
    coingeckoId: reviewed?.coingeckoId ?? null,
    logoUrl: reviewed?.logoUrl ?? null,
    referencePool: token.poolAddress,
    category,
    categoryLabel: category === "meme" ? "Meme" : category,
    priceUsd: null,
    change1hPct: null,
    change24hPct: null,
    change7dPct: null,
    marketCapUsd: token.fdvUsd,
    volume24hUsd: token.volume24hUsd,
    volumeChange24hPct: null,
    high24hUsd: null,
    low24hUsd: null,
    holders: token.holders ?? null,
    liquidityUsd: token.liquidityUsd,
    buySharePct: null,
    createdAt: token.createdAt ?? null,
    sparkline7d: null,
    sparkline24h: null,
    observedAt: token.observedAt,
    verified: reviewed !== undefined,
    launchpad: token,
  };
}

/** Counts passing safety checks out of total fail-closed launchpad gates. */
export function launchpadGateCounts(token: LaunchpadToken): {
  readonly passed: number;
  readonly total: number;
} {
  const checks = buildSafetyGateChecks(token);
  const passed = checks.filter((c) => c.status === "pass").length;
  return { passed, total: checks.length };
}

/** Compact human age label for a newly created pool (e.g. "4m ago", "2h ago", "1d ago"). */
export function formatLaunchpadAge(createdAt: number | null, referenceMs: number): string {
  if (createdAt === null || !Number.isFinite(createdAt)) return "New";
  const diffSec = Math.max(0, Math.floor((referenceMs - createdAt) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

/** Human-friendly display name for GeckoTerminal launchpad DEX slugs. */
export function formatDexName(dex: string | null): string {
  if (dex === null || dex.trim() === "") return "Solana DEX";
  const key = dex.toLowerCase();
  if (key === "pumpswap") return "PumpSwap";
  if (key === "pump-fun") return "Pump.fun";
  if (key.includes("raydium")) return "Raydium";
  if (key.includes("meteora")) return "Meteora";
  if (key.includes("orca")) return "Orca";
  return dex.replace(/[-_]+/g, " ");
}
