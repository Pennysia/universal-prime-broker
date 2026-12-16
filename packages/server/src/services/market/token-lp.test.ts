import type { SolanaLiquidityEvent } from "@upb/coingecko/endpoints/liquidity-events";
import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  createTokenLpRoute,
  LP_DRAIN_THRESHOLD_USD,
  LP_EVENTS_WINDOW_MS,
  LP_FRESH_MS,
  summarizeLpEvents,
  TOKEN_LP_ROUTE_PATH,
  type TokenLpResponse,
} from "./token-lp";

const SOL = mint("So11111111111111111111111111111111111111112");
const SOL_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const CUSTOM_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const CUSTOM_POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const NOW = unixMs(1_797_000_000_000);

function mkEvent(overrides: Partial<SolanaLiquidityEvent> = {}): SolanaLiquidityEvent {
  return {
    id: overrides.id ?? "ev-1",
    kind: overrides.kind ?? "add",
    blockNumber: overrides.blockNumber ?? 300_000_000n,
    blockTimestamp:
      overrides.blockTimestamp === undefined ? unixMs(NOW - 600_000) : overrides.blockTimestamp,
    txHash:
      overrides.txHash === undefined ? "5xTxHashExample111111111111111111111" : overrides.txHash,
    txFromAddress: overrides.txFromAddress === undefined ? CUSTOM_MINT : overrides.txFromAddress,
    baseTokenAddress: overrides.baseTokenAddress ?? SOL,
    quoteTokenAddress: overrides.quoteTokenAddress ?? USDC,
    baseTokenAmount: overrides.baseTokenAmount ?? "100",
    quoteTokenAmount: overrides.quoteTokenAmount ?? "15000",
    baseTokenPriceUsd: overrides.baseTokenPriceUsd ?? 150,
    quoteTokenPriceUsd: overrides.quoteTokenPriceUsd ?? 1,
    volumeUsd: overrides.volumeUsd === undefined ? 30_000 : overrides.volumeUsd,
  };
}

describe("summarizeLpEvents", () => {
  it("computes 24h adds, removes, net flow, largest removal, and significant drain flag", () => {
    const summary = summarizeLpEvents(
      [
        mkEvent({
          id: "add-1",
          kind: "add",
          volumeUsd: 120_000,
          blockTimestamp: unixMs(NOW - 3_600_000),
        }),
        mkEvent({
          id: "rem-big",
          kind: "remove",
          volumeUsd: 420_000,
          blockTimestamp: unixMs(NOW - 900_000),
        }),
        mkEvent({
          id: "rem-small",
          kind: "remove",
          volumeUsd: 25_000,
          blockTimestamp: unixMs(NOW - 1_800_000),
        }),
        // Outside 24h window — excluded
        mkEvent({
          id: "rem-old",
          kind: "remove",
          volumeUsd: 900_000,
          blockTimestamp: unixMs(NOW - LP_EVENTS_WINDOW_MS - 1_000),
        }),
      ],
      NOW,
    );

    expect(summary.addCount24h).toBe(1);
    expect(summary.removeCount24h).toBe(2);
    expect(summary.addedUsd24h).toBe(120_000);
    expect(summary.removedUsd24h).toBe(445_000);
    expect(summary.netFlowUsd24h).toBe(-325_000);
    expect(summary.largestRemoval24h).toEqual({
      id: "rem-big",
      txHash: "5xTxHashExample111111111111111111111",
      volumeUsd: 420_000,
      blockTimestamp: unixMs(NOW - 900_000),
      ageMs: 900_000,
    });
    expect(summary.significantDrain).toBe(true);
  });

  it("fails closed to null USD flow when events in 24h have no observed volumeUsd", () => {
    const summary = summarizeLpEvents(
      [
        mkEvent({
          id: "rem-unpriced",
          kind: "remove",
          volumeUsd: null,
          blockTimestamp: unixMs(NOW - 60_000),
        }),
      ],
      NOW,
    );
    expect(summary.removeCount24h).toBe(1);
    expect(summary.removedUsd24h).toBeNull();
    expect(summary.netFlowUsd24h).toBeNull();
    expect(summary.largestRemoval24h).toBeNull();
    expect(summary.significantDrain).toBe(false);
  });

  it("flags significant drain at threshold >= $50k cumulative removals", () => {
    const summary = summarizeLpEvents(
      [
        mkEvent({ id: "r1", kind: "remove", volumeUsd: LP_DRAIN_THRESHOLD_USD / 2 }),
        mkEvent({ id: "r2", kind: "remove", volumeUsd: LP_DRAIN_THRESHOLD_USD / 2 }),
      ],
      NOW,
    );
    expect(summary.removedUsd24h).toBe(LP_DRAIN_THRESHOLD_USD);
    expect(summary.significantDrain).toBe(true);
  });
});

describe("createTokenLpRoute", () => {
  it("declares public access, serves pinned pool LP events, and caches in memory via SWR", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let calls = 0;

    const route = createTokenLpRoute({
      coingecko: {
        solanaPoolLiquidityEvents: async (pool) => {
          calls += 1;
          expect(pool).toBe(SOL_POOL);
          return {
            ok: true,
            value: {
              pool,
              events: [
                mkEvent({
                  id: "older",
                  kind: "add",
                  volumeUsd: 10_000,
                  blockTimestamp: unixMs(NOW - 1_200_000),
                }),
                mkEvent({
                  id: "newer",
                  kind: "remove",
                  volumeUsd: 80_000,
                  blockTimestamp: unixMs(NOW - 300_000),
                }),
              ],
              observedAt: clock.now(),
            },
          };
        },
      },
      cache,
      clock,
      tokens: REVIEWED_TOKENS,
    });

    expect(route.access).toBe("public");
    expect(route.path).toBe(TOKEN_LP_ROUTE_PATH);

    const app = routeHarness([route], { clock, log, timers });
    const res1 = await app.fetch(`/api/v1/tokens/${SOL}/lp-events`);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as TokenLpResponse;
    expect(body1.poolAddress).toBe(SOL_POOL);
    expect(body1.source).toBe("coingecko");
    expect(body1.reason).toBeNull();
    expect(body1.events.map((e) => e.id)).toEqual(["newer", "older"]);
    expect(body1.summary.significantDrain).toBe(true);
    expect(body1.summary.netFlowUsd24h).toBe(-70_000);
    expect(calls).toBe(1);

    clock.advance(LP_FRESH_MS - 1);
    const res2 = await app.fetch(`/api/v1/tokens/${SOL}/lp-events`);
    expect(res2.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("discovers primary pool via tokenPools for unpinned mints and rejects invalid mints", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });

    const route = createTokenLpRoute({
      coingecko: {
        tokenPools: async () => ({
          ok: true,
          value: [
            {
              address: CUSTOM_POOL,
              dex: "raydium",
              base: CUSTOM_MINT,
              quote: USDC,
              reserveUsd: "250000",
            },
          ],
        }),
        solanaPoolLiquidityEvents: async (pool) => ({
          ok: true,
          value: { pool, events: [], observedAt: clock.now() },
        }),
      },
      cache,
      clock,
      tokens: REVIEWED_TOKENS,
    });
    const app = routeHarness([route], { clock, log, timers });

    expect((await app.fetch("/api/v1/tokens/not-a-mint/lp-events")).status).toBe(400);

    const res = await app.fetch(`/api/v1/tokens/${CUSTOM_MINT}/lp-events`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as TokenLpResponse;
    expect(body.poolAddress).toBe(CUSTOM_POOL);
    expect(body.summary.significantDrain).toBe(false);
    expect(body.summary.netFlowUsd24h).toBe(0);
  });

  it("fails closed with 200 no-store and explicit reason on Demo/Keyless plan_error and never caches failures", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let planErr = true;

    const route = createTokenLpRoute({
      coingecko: {
        solanaPoolLiquidityEvents: async (pool) =>
          planErr
            ? { ok: false, reason: "plan_error", retryAt: null }
            : { ok: true, value: { pool, events: [], observedAt: clock.now() } },
      },
      cache,
      clock,
      tokens: REVIEWED_TOKENS,
    });
    const app = routeHarness([route], { clock, log, timers });

    const degraded = await app.fetch(`/api/v1/tokens/${SOL}/lp-events`);
    expect(degraded.status).toBe(200);
    expect(degraded.headers.get("cache-control")).toBe("no-store");
    const degradedBody = (await degraded.json()) as TokenLpResponse;
    expect(degradedBody.source).toBeNull();
    expect(degradedBody.reason).toBe("plan_error");
    expect(degradedBody.summary.netFlowUsd24h).toBeNull();
    expect(degradedBody.summary.significantDrain).toBe(false);

    // Failures are never cached; subsequent request succeeds when plan is available.
    planErr = false;
    const recovered = await app.fetch(`/api/v1/tokens/${SOL}/lp-events`);
    expect(recovered.status).toBe(200);
    const recoveredBody = (await recovered.json()) as TokenLpResponse;
    expect(recoveredBody.source).toBe("coingecko");
    expect(recoveredBody.reason).toBeNull();
  });

  it("falls back to PumpSwap / Meteora DAMM v2 pool when pinned pool returns bad_response, and returns dex_unsupported otherwise", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const PUMPSWAP_POOL = "2HN5wb5iiQ5x5x5x5x5x5x5x5x5x5x5x5x5x5x5x5x5x";
    const tried: string[] = [];

    const route = createTokenLpRoute({
      coingecko: {
        tokenPools: async () => ({
          ok: true,
          value: [
            { address: SOL_POOL, dex: "orca", base: SOL, quote: USDC, reserveUsd: "50000000" },
            {
              address: PUMPSWAP_POOL,
              dex: "pumpswap",
              base: SOL,
              quote: USDC,
              reserveUsd: "1200000",
            },
          ],
        }),
        solanaPoolLiquidityEvents: async (pool) => {
          tried.push(pool);
          if (pool === SOL_POOL) return { ok: false, reason: "bad_response", retryAt: null };
          return {
            ok: true,
            value: {
              pool,
              events: [mkEvent({ id: "ps-1", kind: "add", volumeUsd: 15_000 })],
              observedAt: clock.now(),
            },
          };
        },
      },
      cache,
      clock,
      tokens: REVIEWED_TOKENS,
    });
    const app = routeHarness([route], { clock, log, timers });
    const res = await app.fetch(`/api/v1/tokens/${SOL}/lp-events`);
    const body = (await res.json()) as TokenLpResponse;
    expect(tried).toEqual([SOL_POOL, PUMPSWAP_POOL]);
    expect(body.poolAddress).toBe(PUMPSWAP_POOL);
    expect(body.reason).toBeNull();
    expect(body.events).toHaveLength(1);

    // When no tracked DEX pool exists, report dex_unsupported cleanly.
    const unsupportedRoute = createTokenLpRoute({
      coingecko: {
        tokenPools: async () => ({
          ok: true,
          value: [
            {
              address: CUSTOM_POOL,
              dex: "orca",
              base: CUSTOM_MINT,
              quote: USDC,
              reserveUsd: "100000",
            },
          ],
        }),
        solanaPoolLiquidityEvents: async () => ({
          ok: false,
          reason: "bad_response",
          retryAt: null,
        }),
      },
      cache: createCacheFactory({ clock, log, timers }),
      clock,
      tokens: REVIEWED_TOKENS,
    });
    const app2 = routeHarness([unsupportedRoute], { clock, log, timers });
    const res2 = await app2.fetch(`/api/v1/tokens/${CUSTOM_MINT}/lp-events`);
    const body2 = (await res2.json()) as TokenLpResponse;
    expect(body2.reason).toBe("dex_unsupported");
  });
});
