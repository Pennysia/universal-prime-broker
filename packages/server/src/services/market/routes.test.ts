import { secretUrl } from "@upb/config/secret";
import { mint, raw, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { Provider, ProviderRegistry } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { jsonPost, routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import { unwiredCoinGecko } from "../../infra/unwired";
import { CHART_SPECS } from "./chart-parse";
import { GECKOTERMINAL_BASE_URL } from "./http";
import { createMarketIntelligenceRoutes, createMarketIntelligenceService } from "./routes";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const SOL_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const HOLDER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const RPC_URL = secretUrl("https://rpc.example.test");

function setup() {
  const clock = fixedClock(unixMs(1_796_904_000_000));
  const timers = fakeTimers(clock);
  const log = captureLog();
  const cache = createCacheFactory({ clock, log, timers });

  const rpc = fakeRpc({
    getTokenSupply: () => ({ value: { amount: "1000000", decimals: 6 } }),
    getTokenLargestAccounts: () => ({ value: [{ address: HOLDER, amount: "250000" }] }),
  });

  const d1 = CHART_SPECS["1D"];
  const chartParams = new URLSearchParams({
    aggregate: String(d1.aggregate),
    limit: String(d1.limit),
    currency: "usd",
    token: SOL,
  });

  const gt = fixtureFetch({
    [`GET ${GECKOTERMINAL_BASE_URL}/networks/solana/pools/${SOL_POOL}/ohlcv/${d1.timeframe}?${chartParams.toString()}`]:
      {
        json: {
          data: { attributes: { ohlcv_list: [[1796903100, 150, 152, 149, 151, 3200]] } },
          meta: { base: { address: SOL }, quote: { address: USDC } },
        },
      },
    [`GET ${GECKOTERMINAL_BASE_URL}/networks/solana/tokens/${SOL}/pools?page=1&sort=h24_volume_usd_desc`]:
      {
        json: {
          data: [
            {
              id: `solana_${SOL_POOL}`,
              type: "pool",
              attributes: {
                address: SOL_POOL,
                name: "SOL / USDC",
                base_token_price_usd: "151",
                reserve_in_usd: "25000000",
                volume_usd: { h24: "8000000" },
                price_change_percentage: { h24: "1.2" },
              },
              relationships: {
                base_token: { data: { id: `solana_${SOL}` } },
                quote_token: { data: { id: `solana_${USDC}` } },
                dex: { data: { id: "orca" } },
              },
            },
          ],
        },
      },
    [`GET ${GECKOTERMINAL_BASE_URL}/networks/solana/pools/${SOL_POOL}/trades`]: {
      json: {
        data: [
          {
            id: "t1",
            type: "trade",
            attributes: {
              tx_hash: "sig-route-1",
              block_timestamp: "2026-12-11T10:00:05Z",
              from_token_address: USDC,
              to_token_address: SOL,
              from_token_amount: "151",
              to_token_amount: "1",
              volume_in_usd: "151",
              is_anomalous: false,
            },
          },
        ],
      },
    },
  });

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    if (req.url === RPC_URL.reveal().href) return rpc.fetch(input, init);
    return gt.fetch(input, init);
  };

  const provider: Provider = {
    id: "jupiter",
    kind: "aggregator",
    needsKey: false,
    needsWallet: false,
    rules: [],
    quote: async (req) => ({
      ok: true,
      quote: {
        provider: "jupiter",
        out: raw(req.amount * 10n),
        providerMin: raw(req.amount * 10n),
        route: [],
        fees: [],
        providerImpactPct: null,
        quotedAt: clock.now(),
        expiresAt: null,
        routeHash: "r",
        payload: null,
      },
    }),
    build: async () => ({ ok: false, status: "unavailable" }),
  };

  const providers: ProviderRegistry = {
    list: () => [provider],
    get: (id) => (id === "jupiter" ? provider : null),
    rules: () => [],
  };

  const service = createMarketIntelligenceService({
    coingecko: unwiredCoinGecko(clock),
    providers,
    rpcUrl: RPC_URL,
    fetch,
    cache,
    clock,
    timers,
    log,
    tokens: REVIEWED_TOKENS,
  });

  const app = routeHarness(service.routes, { clock, log, timers });
  return { app, service, clock, timers };
}

describe("createMarketIntelligenceRoutes", () => {
  it("declares all 7 expected public routes", () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const routes = createMarketIntelligenceRoutes({
      coingecko: unwiredCoinGecko(clock),
      providers: { list: () => [], get: () => null, rules: () => [] },
      rpcUrl: RPC_URL,
      fetch: fixtureFetch({}).fetch,
      cache: createCacheFactory({ clock, log, timers }),
      clock,
      timers,
      log,
    });
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /api/v1/tokens/:mint/chart",
      "GET /api/v1/tokens/:mint/pools",
      "GET /api/v1/tokens/:mint/trades",
      "GET /api/v1/tokens/:mint/holders",
      "GET /api/v1/tokens/:mint/depth",
      "GET /api/v1/tokens/:mint/orderbook",
      "GET /api/v1/tokens/:mint/orderbook/stream",
      "GET /api/v1/stream",
    ]);
    expect(routes.every((r) => r.access === "public")).toBe(true);
    expect(routes.every((r) => r.limit !== null)).toBe(true);
  });

  it("serves chart, pools, trades, holders, depth, and stream through the real router", async () => {
    const { app, service } = setup();

    const chartRes = await app.fetch(`/api/v1/tokens/${SOL}/chart`);
    expect(chartRes.status).toBe(200);
    expect(chartRes.headers.get("cache-control")).toBe(
      "public, max-age=30, stale-while-revalidate=120",
    );
    const chartBody = (await chartRes.json()) as {
      range: string;
      candles: unknown[];
      source: string;
    };
    expect(chartBody.range).toBe("1D");
    expect(chartBody.source).toBe("geckoterminal");
    expect(chartBody.candles).toHaveLength(1);

    const poolsRes = await app.fetch(`/api/v1/tokens/${SOL}/pools`);
    expect(poolsRes.status).toBe(200);
    const poolsBody = (await poolsRes.json()) as { pools: { dex: string }[] };
    expect(poolsBody.pools[0]?.dex).toBe("orca");

    const tradesRes = await app.fetch(`/api/v1/tokens/${SOL}/trades`);
    expect(tradesRes.status).toBe(200);
    const tradesBody = (await tradesRes.json()) as { trades: { txHash: string; side: string }[] };
    expect(tradesBody.trades[0]).toMatchObject({ txHash: "sig-route-1", side: "buy" });

    const holdersRes = await app.fetch(`/api/v1/tokens/${SOL}/holders`);
    expect(holdersRes.status).toBe(200);
    const holdersBody = (await holdersRes.json()) as { top10Pct: number; source: string };
    expect(holdersBody.source).toBe("solana_rpc");
    expect(holdersBody.top10Pct).toBe(25);

    const depthRes = await app.fetch(`/api/v1/tokens/${SOL}/depth`);
    expect(depthRes.status).toBe(200);
    const depthBody = (await depthRes.json()) as { tiers: { available: boolean }[] };
    expect(depthBody.tiers).toHaveLength(4);
    expect(depthBody.tiers.every((t) => t.available)).toBe(true);

    const streamRes = await app.fetch("/api/v1/stream");
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(service.clientCount()).toBe(1);
    service.closeStreams();
    expect(service.clientCount()).toBe(0);
  });

  it("rejects invalid mints, bad ranges, and unsupported HTTP methods", async () => {
    const { app } = setup();

    expect((await app.fetch("/api/v1/tokens/not-a-mint/chart")).status).toBe(400);
    expect((await app.fetch("/api/v1/tokens/not-a-mint/pools")).status).toBe(400);
    expect((await app.fetch("/api/v1/tokens/not-a-mint/trades")).status).toBe(400);
    expect((await app.fetch("/api/v1/tokens/not-a-mint/holders")).status).toBe(400);
    expect((await app.fetch("/api/v1/tokens/not-a-mint/depth")).status).toBe(400);

    expect((await app.fetch(`/api/v1/tokens/${SOL}/chart?range=99Y`)).status).toBe(400);
    expect((await app.fetch(`/api/v1/tokens/${SOL}/chart?range=1D&metric=bad`)).status).toBe(400);
    expect((await app.fetch(`/api/v1/tokens/${SOL}/chart?range=1D&extra=1`)).status).toBe(400);
    expect((await app.fetch("/api/v1/tokens/not-a-mint/orderbook")).status).toBe(400);
    expect((await app.fetch(jsonPost(`/api/v1/tokens/${SOL}/pools`, {}))).status).toBe(405);
  });

  it("returns 502 upstream_unavailable on pools/holders outages and no-store on degraded chart/depth", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const failingFetch: typeof globalThis.fetch = async () => new Response("down", { status: 503 });

    const routes = createMarketIntelligenceRoutes({
      coingecko: unwiredCoinGecko(clock),
      providers: { list: () => [], get: () => null, rules: () => [] },
      rpcUrl: RPC_URL,
      fetch: failingFetch,
      cache,
      clock,
      timers,
      log,
      tokens: REVIEWED_TOKENS,
    });
    const app = routeHarness(routes, { clock, log, timers });

    const poolsRes = await app.fetch(`/api/v1/tokens/${SOL}/pools`);
    expect(poolsRes.status).toBe(502);
    expect(((await poolsRes.json()) as { error: { code: string } }).error.code).toBe(
      "upstream_unavailable",
    );

    const holdersRes = await app.fetch(`/api/v1/tokens/${SOL}/holders`);
    expect(holdersRes.status).toBe(502);

    const chartRes = await app.fetch(`/api/v1/tokens/${SOL}/chart?range=1H`);
    expect(chartRes.status).toBe(200);
    expect(chartRes.headers.get("cache-control")).toBe("no-store");
    expect(((await chartRes.json()) as { source: null; candles: unknown[] }).source).toBeNull();

    const depthRes = await app.fetch(`/api/v1/tokens/${SOL}/depth`);
    expect(depthRes.status).toBe(200);
    expect(depthRes.headers.get("cache-control")).toBe("no-store");
  });
});
