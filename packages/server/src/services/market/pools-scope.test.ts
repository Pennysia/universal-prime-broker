import { mint, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import { unwiredCoinGecko } from "../../infra/unwired";
import { GECKOTERMINAL_BASE_URL } from "./http";
import { createPoolsService, parseTradesScope } from "./pools";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const SOL_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const POOL_B = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const NOW = unixMs(1_796_904_000_000);

describe("parseTradesScope", () => {
  it("defaults omitted/empty to pool, accepts all-pools, and rejects invalid scopes", () => {
    expect(parseTradesScope(undefined)).toBe("pool");
    expect(parseTradesScope("")).toBe("pool");
    expect(parseTradesScope("pool")).toBe("pool");
    expect(parseTradesScope("all-pools")).toBe("all-pools");
    expect(parseTradesScope("multi")).toBeNull();
  });
});

describe("createPoolsService trades scope=all-pools", () => {
  it("uses coingecko.solanaTokenTrades when available and filters anomalous rows", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const fx = fixtureFetch({});

    const service = createPoolsService({
      coingecko: {
        ...unwiredCoinGecko(clock),
        solanaTokenTrades: async (targetMint) => ({
          ok: true,
          value: {
            mint: targetMint,
            observedAt: clock.now(),
            trades: [
              {
                poolAddress: SOL_POOL,
                poolDex: "orca",
                txHash: "sig-all-1",
                txFromAddress: null,
                blockNumber: 300n,
                blockTimestamp: unixMs(NOW - 30_000),
                kind: "buy",
                fromTokenAddress: USDC,
                toTokenAddress: SOL,
                fromTokenAmount: "300",
                toTokenAmount: "2",
                volumeUsd: 300,
                anomalous: false,
              },
              {
                poolAddress: POOL_B,
                poolDex: "raydium",
                txHash: "sig-anomalous",
                txFromAddress: null,
                blockNumber: 301n,
                blockTimestamp: unixMs(NOW - 10_000),
                kind: "sell",
                fromTokenAddress: SOL,
                toTokenAddress: USDC,
                fromTokenAmount: "10",
                toTokenAmount: "1500",
                volumeUsd: 1500,
                anomalous: true,
              },
            ],
          },
        }),
      },
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const res = await service.trades(SOL, { scope: "all-pools" });
    expect(res.scope).toBe("all-pools");
    expect(res.requestedScope).toBe("all-pools");
    expect(res.scopeFallbackReason).toBeNull();
    expect(res.poolAddress).toBeNull();
    expect(res.trades).toHaveLength(1);
    expect(res.trades[0]).toMatchObject({
      txHash: "sig-all-1",
      side: "buy",
      priceUsd: 150,
      poolAddress: SOL_POOL,
    });
    expect(fx.calls).toHaveLength(0);
  });

  it("falls back cleanly to single-pool trades on Demo/Keyless plan_error", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const tradesUrl = `GET ${GECKOTERMINAL_BASE_URL}/networks/solana/pools/${SOL_POOL}/trades`;

    const fx = fixtureFetch({
      [tradesUrl]: {
        json: {
          data: [
            {
              id: "t-1",
              type: "trade",
              attributes: {
                tx_hash: "sig-fallback",
                block_timestamp: "2026-12-11T10:00:05Z",
                from_token_address: USDC,
                to_token_address: SOL,
                from_token_amount: "150",
                to_token_amount: "1",
                volume_in_usd: "150",
                is_anomalous: false,
              },
            },
          ],
        },
      },
    });

    const service = createPoolsService({
      coingecko: {
        ...unwiredCoinGecko(clock),
        solanaTokenTrades: async () => ({ ok: false, reason: "plan_error", retryAt: null }),
      },
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const res = await service.trades(SOL, { scope: "all-pools" });
    expect(res.scope).toBe("pool");
    expect(res.requestedScope).toBe("all-pools");
    expect(res.scopeFallbackReason).toBe("plan_error");
    expect(res.poolAddress).toBe(SOL_POOL);
    expect(res.trades[0]?.txHash).toBe("sig-fallback");
  });
});
