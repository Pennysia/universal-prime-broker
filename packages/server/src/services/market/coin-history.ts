/**
 * CoinGecko Demo+ historical daily snapshot valuation route (`access: "public"`):
 * - `GET /api/v1/tokens/:key/history?date=dd-mm-yyyy`
 * Resolves `:key` via reviewed mint/symbol/id, Solana platform index, or CoinGecko ID.
 * Memory-only SWR <= 6h (Rule 13); strict `dd-mm-yyyy` non-future validation; fails closed.
 */
import { COIN_HISTORY_TTL_MS, isValidHistoryDate } from "@upb/coingecko/endpoints/coin-history";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import { isAddress, type TokenInfo, mint as toMint, type UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import type { SwrCacheFactory } from "../../module";

export const TOKEN_HISTORY_PATH = "/api/v1/tokens/:key/history";

const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const HISTORY_FRESH_MS = 60 * 60_000;
const HISTORY_STALE_MS = COIN_HISTORY_TTL_MS - HISTORY_FRESH_MS; // 5h; fresh + stale = 6h

export interface CoinHistoryRouteResponse {
  readonly coinId: string | null;
  readonly symbol: string | null;
  readonly date: string;
  readonly priceUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly source: "coingecko";
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export interface CoinHistoryRoutesDeps {
  readonly coingecko: Partial<Pick<CoinGeckoExtras, "coinHistory" | "solanaPlatformIndex">>;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

interface HistoryQuery {
  readonly date: string;
}

interface ResolvedTarget {
  readonly coinId: string | null;
  readonly symbol: string | null;
}

const HistoryQuerySchema: Schema<HistoryQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["date query parameter is required (dd-mm-yyyy)"] };
    }
    const rawDate = (input as Record<string, unknown>)["date"];
    if (typeof rawDate !== "string") {
      return { ok: false, issues: ["date query parameter is required (dd-mm-yyyy)"] };
    }
    const date = rawDate.trim();
    if (!isValidHistoryDate(date)) {
      return { ok: false, issues: ["date must be a valid dd-mm-yyyy calendar date"] };
    }
    return { ok: true, value: { date } };
  },
};

/** Returns true when a valid `dd-mm-yyyy` date is strictly after the UTC calendar day of `now`. */
export function isFutureHistoryDate(dateDdMmYyyy: string, now: UnixMs): boolean {
  const [dd = "", mm = "", yyyy = ""] = dateDdMmYyyy.split("-");
  const targetDayMs = Date.UTC(
    Number.parseInt(yyyy, 10),
    Number.parseInt(mm, 10) - 1,
    Number.parseInt(dd, 10),
  );
  const current = new Date(now);
  const todayUtcMs = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate(),
  );
  return targetDayMs > todayUtcMs;
}

function emptySnapshot(
  coinId: string | null,
  symbol: string | null,
  date: string,
  reason: string,
): CoinHistoryRouteResponse {
  return {
    coinId,
    symbol,
    date,
    priceUsd: null,
    marketCapUsd: null,
    volume24hUsd: null,
    source: "coingecko",
    observedAt: null,
    reason,
  };
}

export function createCoinHistoryRoutes(deps: CoinHistoryRoutesDeps): readonly AnyRoute[] {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const byMint = new Map<string, TokenInfo>();
  const bySymbol = new Map<string, TokenInfo>();
  const byCoinId = new Map<string, TokenInfo>();
  for (const token of tokens) {
    byMint.set(token.mint, token);
    bySymbol.set(token.symbol.toUpperCase(), token);
    if (token.coingeckoId !== null) {
      byCoinId.set(token.coingeckoId.toLowerCase(), token);
    }
  }

  const historyCache = deps.cache.create<CoinHistoryRouteResponse>("market.coin_history", {
    freshMs: HISTORY_FRESH_MS,
    staleMs: HISTORY_STALE_MS,
    maxEntries: 512,
  });

  async function resolveKey(rawKey: string | undefined): Promise<ResolvedTarget | "invalid"> {
    if (rawKey === undefined) return "invalid";
    const key = rawKey.trim();
    if (key.length === 0 || key.length > 128) return "invalid";

    const mintHit = byMint.get(key);
    if (mintHit !== undefined) {
      return { coinId: mintHit.coingeckoId, symbol: mintHit.symbol };
    }
    const symHit = bySymbol.get(key.toUpperCase());
    if (symHit !== undefined) {
      return { coinId: symHit.coingeckoId, symbol: symHit.symbol };
    }
    const idHit = byCoinId.get(key.toLowerCase());
    if (idHit !== undefined && idHit.coingeckoId !== null) {
      return { coinId: idHit.coingeckoId, symbol: idHit.symbol };
    }

    if (isAddress(key)) {
      if (deps.coingecko.solanaPlatformIndex !== undefined) {
        const idx = await deps.coingecko.solanaPlatformIndex("interactive").catch(() => null);
        const mapped = idx?.ok ? idx.value.byMint.get(toMint(key)) : undefined;
        if (mapped !== undefined) {
          return { coinId: mapped.id, symbol: mapped.symbol.toUpperCase() };
        }
      }
      return { coinId: null, symbol: null };
    }

    const lowered = key.toLowerCase();
    if (COIN_ID_RE.test(lowered)) {
      return { coinId: lowered, symbol: null };
    }
    return "invalid";
  }

  const historyRoute: Route<HistoryQuery, unknown, CoinHistoryRouteResponse | Response> = {
    method: "GET",
    path: TOKEN_HISTORY_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: HistoryQuerySchema,
    cache: {
      maxAgeS: Math.floor(HISTORY_FRESH_MS / 1_000),
      swrS: Math.floor(HISTORY_STALE_MS / 1_000),
    },
    deadlineMs: 8_000,
    async handler(ctx) {
      const { date } = ctx.query;
      if (isFutureHistoryDate(date, ctx.now)) {
        throw new ApiError("bad_request", "date cannot be in the future", {
          reason: "future_date",
        });
      }

      const target = await resolveKey(ctx.params["key"]);
      if (target === "invalid") {
        throw new ApiError("bad_request", "invalid token symbol, mint, or coin id", {
          reason: "key",
        });
      }
      if (target.coinId === null) {
        return json(emptySnapshot(null, target.symbol, date, "not_found"), 200, "no-store");
      }

      const loader = deps.coingecko.coinHistory;
      if (loader === undefined) {
        return json(
          emptySnapshot(target.coinId, target.symbol, date, "unavailable"),
          200,
          "no-store",
        );
      }

      const coinId = target.coinId;
      const cacheKey = `${coinId}:${date}`;
      try {
        return await historyCache.get(cacheKey, async () => {
          const res = await loader(coinId, date, "interactive").catch(() => ({
            ok: false as const,
            reason: "unreachable" as const,
            retryAt: null,
          }));
          if (!res.ok) throw new Error(res.reason);
          const snap = res.value;
          if (snap.priceUsd === null) {
            throw new Error("no_snapshot_data");
          }
          return {
            coinId: snap.coinId,
            symbol: target.symbol ?? snap.symbol,
            date: snap.date,
            priceUsd: snap.priceUsd,
            marketCapUsd: snap.marketCapUsd,
            volume24hUsd: snap.volume24hUsd,
            source: "coingecko",
            observedAt: snap.observedAt,
            reason: null,
          };
        });
      } catch (err) {
        const reason = err instanceof Error && err.message.length > 0 ? err.message : "unreachable";
        return json(emptySnapshot(coinId, target.symbol, date, reason), 200, "no-store");
      }
    },
  };

  return [historyRoute];
}
