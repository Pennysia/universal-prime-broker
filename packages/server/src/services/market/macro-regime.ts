/**
 * Macro Cycle Regime, AI Market Insights & Sector Rotation route (`GET /api/v1/market/macro-regime`).
 * - Parallel memory-only SWR fetch (<= 24 h): `marketInsights`, `globalFearGreedChart(30)`,
 *   `globalMarketCapChart(30)`, `trending.categories`, `defiMarket`, and live perp funding.
 * - Fails closed: Analyst+ endpoints degrade cleanly with explicit `reason` on Keyless/Demo
 *   without synthesizing points; unmatched sectors return `avgFundingHourlyBps: null` (`"spot_only"`).
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CgFailure, CgResult } from "@upb/coingecko/types";
import type { Clock } from "@upb/core/model/runtime";
import { json } from "../../http/respond";
import type { Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import {
  buildSectorRotation,
  classifyFearGreedRegime,
  computeChange30dPct,
} from "./macro-regime-rotation";
import type {
  MacroRegimeResponse,
  MacroRegimeSectionReason,
  PerpMarketsLoader,
  PerpVenueBatchLike,
} from "./macro-regime-types";

export const MACRO_REGIME_PATH = "/api/v1/market/macro-regime";
/** Memory-only SWR <= 24 h (Rule 13): 5 m fresh, 60 m stale. */
export const MACRO_REGIME_FRESH_MS = 5 * 60_000;
export const MACRO_REGIME_STALE_MS = 60 * 60_000;

function mapFailureReason(reason: CgFailure): MacroRegimeSectionReason {
  return reason === "plan_error" ? "analyst_tier_required" : reason;
}

async function safeCg<T>(call: (() => Promise<CgResult<T>>) | null): Promise<CgResult<T> | null> {
  if (call === null) return null;
  try {
    return await call();
  } catch {
    return { ok: false, reason: "unreachable", retryAt: null };
  }
}

export interface MacroRegimeDeps {
  readonly coingecko: Partial<
    Pick<
      CoinGeckoExtras,
      "marketInsights" | "globalFearGreedChart" | "globalMarketCapChart" | "trending" | "defiMarket"
    >
  >;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly listPerps?: PerpMarketsLoader;
}

export function createMacroRegimeRoute(
  deps: MacroRegimeDeps,
): Route<unknown, unknown, MacroRegimeResponse | Response> {
  const swr = deps.cache.create<MacroRegimeResponse>("market.macro_regime", {
    freshMs: MACRO_REGIME_FRESH_MS,
    staleMs: MACRO_REGIME_STALE_MS,
    maxEntries: 2,
  });

  async function build(signal?: AbortSignal): Promise<MacroRegimeResponse> {
    const { marketInsights, globalFearGreedChart, globalMarketCapChart, trending, defiMarket } =
      deps.coingecko;

    const [insightsRes, fgRes, mcapRes, trendingRes, defiRes, perpBatches] = await Promise.all([
      safeCg(marketInsights ? () => marketInsights("interactive") : null),
      safeCg(globalFearGreedChart ? () => globalFearGreedChart("30", "interactive") : null),
      safeCg(globalMarketCapChart ? () => globalMarketCapChart("30", "interactive") : null),
      safeCg(trending ? () => trending("interactive") : null),
      safeCg(defiMarket ? () => defiMarket("interactive") : null),
      deps.listPerps
        ? deps.listPerps(signal).catch((): readonly PerpVenueBatchLike[] => [])
        : Promise.resolve<readonly PerpVenueBatchLike[]>([]),
    ]);

    const insights =
      insightsRes === null
        ? { items: [], observedAt: null, reason: "unavailable" as const }
        : insightsRes.ok
          ? {
              items: insightsRes.value.items,
              observedAt: insightsRes.value.observedAt,
              reason: null,
            }
          : { items: [], observedAt: null, reason: mapFailureReason(insightsRes.reason) };

    const fearGreed =
      fgRes === null
        ? {
            days: "30" as const,
            points: [],
            latest: null,
            regime: null,
            observedAt: null,
            reason: "unavailable" as const,
          }
        : fgRes.ok
          ? {
              days: "30" as const,
              points: fgRes.value.points,
              latest: fgRes.value.latest,
              regime: classifyFearGreedRegime(fgRes.value.latest?.value ?? null),
              observedAt: fgRes.value.observedAt,
              reason: null,
            }
          : {
              days: "30" as const,
              points: [],
              latest: null,
              regime: null,
              observedAt: null,
              reason: mapFailureReason(fgRes.reason),
            };

    const marketCap =
      mcapRes === null
        ? {
            days: "30" as const,
            points: [],
            volumes: [],
            change30dPct: null,
            observedAt: null,
            reason: "unavailable" as const,
          }
        : mcapRes.ok
          ? {
              days: "30" as const,
              points: mcapRes.value.marketCaps,
              volumes: mcapRes.value.volumes,
              change30dPct: computeChange30dPct(mcapRes.value.marketCaps),
              observedAt: mcapRes.value.observedAt,
              reason: null,
            }
          : {
              days: "30" as const,
              points: [],
              volumes: [],
              change30dPct: null,
              observedAt: null,
              reason: mapFailureReason(mcapRes.reason),
            };

    const defi = defiRes?.ok ? defiRes.value : null;
    const trendingCategories = trendingRes?.ok ? trendingRes.value.categories : [];
    const sectorRotation = buildSectorRotation(trendingCategories, insights.items, perpBatches);
    const hasAnyCg =
      insightsRes?.ok === true ||
      fgRes?.ok === true ||
      mcapRes?.ok === true ||
      trendingRes?.ok === true ||
      defiRes?.ok === true;

    return {
      insights,
      fearGreed,
      marketCap,
      defi,
      trendingCategories,
      sectorRotation,
      observedAt: deps.clock.now(),
      source: hasAnyCg ? "coingecko" : null,
    };
  }

  return {
    method: "GET",
    path: MACRO_REGIME_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 120, swrS: 600 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const data = await swr.get("singleton", () => build(ctx.signal));
      if (data.source === null) {
        swr.delete("singleton");
        return json(data, 200, "no-store");
      }
      return data;
    },
  };
}
