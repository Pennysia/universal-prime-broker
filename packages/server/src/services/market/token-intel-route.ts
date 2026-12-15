/**
 * Upgraded `GET /api/v1/tokens/:key/intel` route (`access: "public"`):
 * - Optional `?deep=1` + `?days=7|30` (default `"7"`) for 7d/30d holder trend & Top 10 traders
 * - Preserves all 10 `solanaTopTraders` rows, 4-band `holderDistribution`, and server-computed
 *   `smartMoneyAvgEntryUsd` (non-null ONLY when >= 3 traders have finite positive `avgBuyPriceUsd`)
 * - Fails closed with explicit reasons on keyless/demo tiers; memory-only SWR cache (<= 24 h).
 */
import type { HoldersChartDays } from "@upb/coingecko/endpoints/holders-chart";
import type { SolanaTopTrader } from "@upb/coingecko/endpoints/top-traders";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import { isAddress, type Mint, type TokenInfo, mint as toMint } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { classifyAssetProfile, isRegulatedIssuerAsset } from "@upb/core/screener-score";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { Route, Schema } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import {
  emptyIntel,
  evaluateTokenIntel,
  maxPoolReserveUsd,
  type TokenIntelRouteResponse,
} from "./token-intel";

export const TOKEN_INTEL_ROUTE_PATH = "/api/v1/tokens/:key/intel";
export const MIN_SMART_MONEY_TRADERS = 3;

/**
 * Volume-weighted average entry USD (median fallback when < 3 traders carry buy volume).
 * Fails closed to `null` unless >= 3 traders have finite positive `avgBuyPriceUsd`.
 */
export function computeSmartMoneyAvgEntryUsd(
  traders: readonly SolanaTopTrader[] | null | undefined,
): number | null {
  if (!traders || traders.length < MIN_SMART_MONEY_TRADERS) return null;
  const eligible = traders.filter(
    (t): t is SolanaTopTrader & { readonly avgBuyPriceUsd: number } =>
      t.avgBuyPriceUsd !== null && Number.isFinite(t.avgBuyPriceUsd) && t.avgBuyPriceUsd > 0,
  );
  if (eligible.length < MIN_SMART_MONEY_TRADERS) return null;
  const weighted = eligible.filter(
    (t): t is typeof t & { readonly totalBuyUsd: number } =>
      t.totalBuyUsd !== null && Number.isFinite(t.totalBuyUsd) && t.totalBuyUsd > 0,
  );
  if (weighted.length >= MIN_SMART_MONEY_TRADERS) {
    let sum = 0;
    let totalW = 0;
    for (const t of weighted) {
      sum += t.avgBuyPriceUsd * t.totalBuyUsd;
      totalW += t.totalBuyUsd;
    }
    const avg = totalW > 0 ? sum / totalW : Number.NaN;
    return Number.isFinite(avg) && avg > 0 ? avg : null;
  }
  const sorted = eligible.map((t) => t.avgBuyPriceUsd).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid];
  const lo = sorted[mid - 1];
  if (hi === undefined) return null;
  const median = sorted.length % 2 === 1 ? hi : lo !== undefined ? (lo + hi) / 2 : Number.NaN;
  return Number.isFinite(median) && median > 0 ? median : null;
}

export interface ParsedTokenIntelQuery {
  readonly deep: boolean;
  readonly days: HoldersChartDays;
}

export const tokenIntelQuerySchema: Schema<ParsedTokenIntelQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const r = input as Record<string, unknown>;
    for (const k of Object.keys(r)) {
      if (k !== "deep" && k !== "days") {
        return { ok: false, issues: [`unknown query parameter: ${k}`] };
      }
    }
    const rawDeep = r["deep"];
    let deep = false;
    if (rawDeep === undefined || rawDeep === "" || rawDeep === "0" || rawDeep === "false") {
      deep = false;
    } else if (rawDeep === "1" || rawDeep === "true") {
      deep = true;
    } else {
      return { ok: false, issues: ["deep must be true or false"] };
    }
    const rawDays = r["days"];
    let days: HoldersChartDays = "7";
    if (rawDays === undefined || rawDays === "" || rawDays === "7") {
      days = "7";
    } else if (rawDays === "30") {
      days = "30";
    } else {
      return { ok: false, issues: ["days must be 7 or 30"] };
    }
    return { ok: true, value: { deep, days } };
  },
};

export interface TokenIntelRouteDeps {
  readonly coingecko: Partial<
    Pick<
      CoinGeckoExtras,
      "solanaTokenInfo" | "solanaTopHolders" | "solanaTopTraders" | "solanaHoldersChart"
    >
  > &
    Partial<Pick<CoinGecko, "tokenPools">>;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

export function createTokenIntelRoute(
  deps: TokenIntelRouteDeps,
): Route<ParsedTokenIntelQuery, unknown, TokenIntelRouteResponse | Response> {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const bySymbol = new Map<string, Mint>();
  const reviewedByMint = new Map<string, TokenInfo>();
  for (const t of tokens) {
    bySymbol.set(t.symbol.toUpperCase(), t.mint);
    reviewedByMint.set(t.mint, t);
  }

  const intelCache = deps.cache.create<TokenIntelRouteResponse>("market.token_intel", {
    freshMs: 120_000,
    staleMs: 600_000,
    maxEntries: 200,
  });
  const deepIntelCache = deps.cache.create<TokenIntelRouteResponse>("market.token_intel_deep", {
    freshMs: 300_000,
    staleMs: 900_000,
    maxEntries: 128,
  });

  function resolveMint(rawKey: string | undefined): Mint | null {
    if (rawKey === undefined) return null;
    const key = rawKey.trim();
    if (key.length === 0 || key.length > 128) return null;
    const reviewed = bySymbol.get(key.toUpperCase());
    if (reviewed !== undefined) return reviewed;
    return isAddress(key) ? toMint(key) : null;
  }

  return {
    method: "GET",
    path: TOKEN_INTEL_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: tokenIntelQuerySchema,
    cache: { maxAgeS: 120, swrS: 600 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const targetMint = resolveMint(ctx.params["key"]);
      if (targetMint === null) {
        throw new ApiError("bad_request", "invalid token symbol or mint", { reason: "key" });
      }
      const { deep, days } = ctx.query;
      const reviewed = reviewedByMint.get(targetMint) ?? null;
      const {
        solanaTokenInfo,
        solanaTopHolders,
        solanaTopTraders,
        solanaHoldersChart,
        tokenPools,
      } = deps.coingecko;
      if (
        solanaTokenInfo === undefined &&
        solanaTopHolders === undefined &&
        tokenPools === undefined
      ) {
        return json(emptyIntel(targetMint, reviewed, "unavailable"), 200, "no-store");
      }

      const activeCache = deep ? deepIntelCache : intelCache;
      const cacheKey = deep ? `${targetMint}:${days}` : targetMint;
      try {
        return await activeCache.get(cacheKey, async () => {
          const [infoRes, poolsRes, tradersRes, chartRes] = await Promise.all([
            solanaTokenInfo?.load(targetMint, "interactive").catch(() => null) ??
              Promise.resolve(null),
            tokenPools?.(targetMint, "interactive").catch(() => null) ?? Promise.resolve(null),
            deep && solanaTopTraders !== undefined
              ? solanaTopTraders.load(targetMint, "interactive").catch(() => null)
              : Promise.resolve(null),
            deep && solanaHoldersChart !== undefined
              ? solanaHoldersChart.load(targetMint, days, "interactive").catch(() => null)
              : Promise.resolve(null),
          ]);

          const info = infoRes?.ok ? infoRes.value : null;
          const pools = poolsRes?.ok ? poolsRes.value : null;
          const needHolders = info?.holderDistribution?.top10Pct == null;
          const holdersRes =
            needHolders && solanaTopHolders !== undefined
              ? await solanaTopHolders.load(targetMint, "interactive").catch(() => null)
              : null;
          const holders = holdersRes?.ok ? holdersRes.value : null;
          if (info === null && holders === null && pools === null) {
            const firstReason =
              (infoRes && !infoRes.ok ? infoRes.reason : null) ??
              (holdersRes && !holdersRes.ok ? holdersRes.reason : null) ??
              (poolsRes && !poolsRes.ok ? poolsRes.reason : null) ??
              "unreachable";
            throw new Error(firstReason);
          }

          const holderDistribution = info?.holderDistribution ?? null;
          const top10Pct = holderDistribution?.top10Pct ?? holders?.top10Pct ?? null;
          const top20Pct = holders?.top20Pct ?? null;
          const topPoolReserveUsd = pools !== null ? maxPoolReserveUsd(pools) : null;
          const { alerts, riskLevel } = evaluateTokenIntel({
            info,
            top10Pct,
            topPoolReserveUsd,
            isReviewed: reviewed !== null,
            isRegulatedIssuer: isRegulatedIssuerAsset(reviewed),
          });

          const topTraders = tradersRes?.ok ? tradersRes.value.traders : null;
          const topTradersReason = !deep
            ? null
            : solanaTopTraders === undefined
              ? "unavailable"
              : tradersRes === null
                ? "unreachable"
                : tradersRes.ok
                  ? null
                  : tradersRes.reason;

          const holdersChart = chartRes?.ok ? chartRes.value : null;
          const holdersChartReason = !deep
            ? null
            : solanaHoldersChart === undefined
              ? "unavailable"
              : chartRes === null
                ? "unreachable"
                : chartRes.ok
                  ? null
                  : chartRes.reason;

          return {
            mint: targetMint,
            reviewedSymbol: reviewed?.symbol ?? null,
            assetProfile: classifyAssetProfile(reviewed),
            info,
            holderDistribution,
            top10Pct,
            top20Pct,
            topPoolReserveUsd,
            poolCount: pools?.length ?? 0,
            alerts,
            riskLevel,
            topTraders,
            topTradersReason,
            smartMoneyAvgEntryUsd: computeSmartMoneyAvgEntryUsd(topTraders),
            holdersChart,
            holdersChartReason,
            observedAt: deps.clock.now(),
            reason: null,
          };
        });
      } catch (err) {
        const reason = err instanceof Error && err.message.length > 0 ? err.message : "unreachable";
        return json(emptyIntel(targetMint, reviewed, reason), 200, "no-store");
      }
    },
  };
}
