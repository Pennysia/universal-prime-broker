import type { CoinHistorySnapshot } from "@upb/coingecko/endpoints/coin-history";
import { type Mint, mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  type CoinHistoryRouteResponse,
  createCoinHistoryRoutes,
  isFutureHistoryDate,
  TOKEN_HISTORY_PATH,
} from "./coin-history";

// 2026-12-15T12:00:00Z
const NOW = unixMs(Date.UTC(2026, 11, 15, 12, 0, 0));
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const EXTRA_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

function setup(
  opts: {
    snapshot?: Partial<CoinHistorySnapshot>;
    failReason?: "unreachable" | "not_found" | "rate_limited";
    omitLoader?: boolean;
    platformMap?: ReadonlyMap<Mint, { id: string; symbol: string; name: string }>;
  } = {},
) {
  const clock = fixedClock(NOW);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });
  const calls: { coinId: string; date: string }[] = [];

  const routes = createCoinHistoryRoutes({
    clock,
    cache,
    tokens: REVIEWED_TOKENS,
    coingecko: {
      ...(opts.omitLoader
        ? {}
        : {
            coinHistory: async (coinId, date) => {
              calls.push({ coinId, date });
              if (opts.failReason !== undefined) {
                return { ok: false, reason: opts.failReason, retryAt: null };
              }
              return {
                ok: true,
                value: {
                  coinId,
                  symbol: opts.snapshot?.symbol ?? coinId.slice(0, 3).toUpperCase(),
                  name: opts.snapshot?.name ?? coinId,
                  date,
                  priceUsd: opts.snapshot?.priceUsd !== undefined ? opts.snapshot.priceUsd : 192.4,
                  priceBtc: 0.00195,
                  priceEth: 0.055,
                  marketCapUsd:
                    opts.snapshot?.marketCapUsd !== undefined
                      ? opts.snapshot.marketCapUsd
                      : 91_500_000_000,
                  volume24hUsd:
                    opts.snapshot?.volume24hUsd !== undefined
                      ? opts.snapshot.volume24hUsd
                      : 4_800_000_000,
                  observedAt: NOW,
                },
              };
            },
          }),
      ...(opts.platformMap !== undefined
        ? {
            solanaPlatformIndex: async () => {
              const entries = [...(opts.platformMap?.entries() ?? [])];
              return {
                ok: true as const,
                value: {
                  byCoinId: new Map(entries.map(([m, v]) => [v.id, m])),
                  byMint: new Map(
                    entries.map(([m, v]) => [m, { id: v.id, symbol: v.symbol, name: v.name }]),
                  ),
                  observedAt: NOW,
                },
              };
            },
          }
        : {}),
    },
  });

  return { app: routeHarness(routes, { clock, log, timers }), routes, calls, clock };
}

describe("GET /api/v1/tokens/:key/history", () => {
  it("resolves reviewed symbol, reviewed mint, direct CoinGecko ID, and platform-indexed mint with 6h SWR", async () => {
    const { app, routes, calls } = setup({
      platformMap: new Map([[EXTRA_MINT, { id: "custom-coin", symbol: "cstm", name: "Custom" }]]),
    });
    expect(routes).toHaveLength(1);
    expect(routes[0]?.access).toBe("public");
    expect(routes[0]?.path).toBe(TOKEN_HISTORY_PATH);

    // Reviewed symbol (case-insensitive)
    const symRes = await app.fetch("/api/v1/tokens/sol/history?date=15-12-2026");
    expect(symRes.status).toBe(200);
    expect(symRes.headers.get("cache-control")).toBe(
      "public, max-age=3600, stale-while-revalidate=18000",
    );
    const symBody = (await symRes.json()) as CoinHistoryRouteResponse;
    expect(symBody).toEqual({
      coinId: "solana",
      symbol: "SOL",
      date: "15-12-2026",
      priceUsd: 192.4,
      marketCapUsd: 91_500_000_000,
      volume24hUsd: 4_800_000_000,
      source: "coingecko",
      observedAt: NOW,
      reason: null,
    });
    expect(calls).toEqual([{ coinId: "solana", date: "15-12-2026" }]);

    // Reviewed mint hits same SWR cache entry (no extra upstream call)
    const mintRes = await app.fetch(`/api/v1/tokens/${SOL_MINT}/history?date=15-12-2026`);
    expect(mintRes.status).toBe(200);
    expect(calls).toHaveLength(1);

    // Direct CoinGecko ID (e.g. bitcoin)
    const btcRes = await app.fetch("/api/v1/tokens/bitcoin/history?date=01-01-2025");
    expect(btcRes.status).toBe(200);
    const btcBody = (await btcRes.json()) as CoinHistoryRouteResponse;
    expect(btcBody.coinId).toBe("bitcoin");
    expect(btcBody.reason).toBeNull();
    expect(calls).toHaveLength(2);

    // Unreviewed mint resolved via solanaPlatformIndex
    const extraRes = await app.fetch(`/api/v1/tokens/${EXTRA_MINT}/history?date=01-01-2025`);
    expect(extraRes.status).toBe(200);
    const extraBody = (await extraRes.json()) as CoinHistoryRouteResponse;
    expect(extraBody).toMatchObject({ coinId: "custom-coin", symbol: "CSTM", reason: null });
  });

  it("rejects malformed dates, missing dates, future dates, and invalid keys with 400", async () => {
    const { app, calls } = setup();
    expect(isFutureHistoryDate("15-12-2026", NOW)).toBe(false);
    expect(isFutureHistoryDate("16-12-2026", NOW)).toBe(true);

    for (const url of [
      "/api/v1/tokens/SOL/history",
      "/api/v1/tokens/SOL/history?date=2026-12-15",
      "/api/v1/tokens/SOL/history?date=31-02-2026",
      "/api/v1/tokens/SOL/history?date=16-12-2026",
      "/api/v1/tokens/SOL/history?date=01-01-2030",
      "/api/v1/tokens/bad!key/history?date=15-12-2026",
    ]) {
      const res = await app.fetch(url);
      expect(res.status, `expected 400 for ${url}`).toBe(400);
      expect(await errorCode(res)).toBe("bad_request");
    }
    expect(calls).toHaveLength(0);
  });

  it("fails closed to null with reason and no-store when snapshot is absent or upstream fails", async () => {
    const empty = setup({ snapshot: { priceUsd: null, marketCapUsd: null, volume24hUsd: null } });
    const emptyRes = await empty.app.fetch("/api/v1/tokens/SOL/history?date=01-01-2019");
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers.get("cache-control")).toBe("no-store");
    expect(await emptyRes.json()).toEqual({
      coinId: "solana",
      symbol: "SOL",
      date: "01-01-2019",
      priceUsd: null,
      marketCapUsd: null,
      volume24hUsd: null,
      source: "coingecko",
      observedAt: null,
      reason: "no_snapshot_data",
    });

    const down = setup({ failReason: "rate_limited" });
    const downRes = await down.app.fetch("/api/v1/tokens/SOL/history?date=15-12-2026");
    expect(downRes.status).toBe(200);
    expect(downRes.headers.get("cache-control")).toBe("no-store");
    expect(await downRes.json()).toMatchObject({
      coinId: "solana",
      priceUsd: null,
      observedAt: null,
      reason: "rate_limited",
    });

    const noLoader = setup({ omitLoader: true });
    const noLoaderRes = await noLoader.app.fetch("/api/v1/tokens/SOL/history?date=15-12-2026");
    expect(noLoaderRes.status).toBe(200);
    expect(noLoaderRes.headers.get("cache-control")).toBe("no-store");
    expect(await noLoaderRes.json()).toMatchObject({ priceUsd: null, reason: "unavailable" });

    // Unmapped mint fails closed
    const unmappedRes = await empty.app.fetch(
      `/api/v1/tokens/${EXTRA_MINT}/history?date=15-12-2026`,
    );
    expect(unmappedRes.status).toBe(200);
    expect(unmappedRes.headers.get("cache-control")).toBe("no-store");
    expect(await unmappedRes.json()).toMatchObject({
      coinId: null,
      priceUsd: null,
      reason: "not_found",
    });
  });
});
