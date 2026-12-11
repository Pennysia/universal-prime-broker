import { mint } from "@upb/core/model/amount";
import type { ApiError } from "@upb/core/model/errors";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import { unwiredCoinGecko } from "../../infra/unwired";
import { GECKOTERMINAL_BASE_URL } from "./http";
import {
  createPoolsService,
  POOLS_FRESH_MS,
  parsePoolTrades,
  parseTokenPools,
  TRADES_FRESH_MS,
} from "./pools";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const SOL_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const POOL_B = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const CUSTOM_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

function poolItem(overrides: {
  address?: string;
  name?: string;
  dex?: string;
  baseMint?: string;
  quoteMint?: string;
  basePrice?: string | null;
  quotePrice?: string | null;
  reserve?: string | null;
  vol24h?: string | null;
  chg24h?: string | null;
}) {
  return {
    id: `solana_${overrides.address ?? POOL_B}`,
    type: "pool",
    attributes: {
      address: overrides.address ?? POOL_B,
      name: overrides.name ?? "SOL / USDC 0.04%",
      base_token_price_usd: overrides.basePrice === undefined ? "152.5" : overrides.basePrice,
      quote_token_price_usd: overrides.quotePrice === undefined ? "1.0" : overrides.quotePrice,
      reserve_in_usd: overrides.reserve === undefined ? "5000000.25" : overrides.reserve,
      volume_usd: { h24: overrides.vol24h === undefined ? "12000000" : overrides.vol24h },
      price_change_percentage: { h24: overrides.chg24h === undefined ? "-3.25" : overrides.chg24h },
    },
    relationships: {
      base_token: { data: { id: `solana_${overrides.baseMint ?? SOL}`, type: "token" } },
      quote_token: { data: { id: `solana_${overrides.quoteMint ?? USDC}`, type: "token" } },
      dex: { data: { id: overrides.dex ?? "orca", type: "dex" } },
    },
  };
}

function tradeItem(fields: Record<string, unknown> = {}) {
  return {
    id: "tr-1",
    type: "trade",
    attributes: {
      tx_hash: "sig-1",
      block_timestamp: "2026-12-11T10:00:05Z",
      from_token_address: USDC,
      to_token_address: SOL,
      from_token_amount: "305",
      to_token_amount: "2",
      volume_in_usd: "305.0",
      is_anomalous: false,
      ...fields,
    },
  };
}

describe("parseTokenPools", () => {
  it("parses pools, sorts by 24h volume descending, preserves negative change and nulls", () => {
    const parsed = parseTokenPools(
      {
        data: [
          poolItem({ address: POOL_B, dex: "raydium", vol24h: "1000", chg24h: "-4.5" }),
          poolItem({
            address: SOL_POOL,
            dex: "orca",
            vol24h: "9000",
            reserve: null,
            chg24h: null,
          }),
          poolItem({ address: "not-valid-address" }),
        ],
      },
      SOL,
    );
    expect(parsed).toEqual([
      {
        address: SOL_POOL,
        dex: "orca",
        baseSymbol: "SOL",
        quoteSymbol: "USDC",
        priceUsd: 152.5,
        reserveUsd: null,
        volume24hUsd: 9000,
        priceChange24hPct: null,
      },
      {
        address: POOL_B,
        dex: "raydium",
        baseSymbol: "SOL",
        quoteSymbol: "USDC",
        priceUsd: 152.5,
        reserveUsd: 5_000_000.25,
        volume24hUsd: 1000,
        priceChange24hPct: -4.5,
      },
    ]);
  });

  it("picks quote_token_price_usd when requested mint is the quote token", () => {
    const parsed = parseTokenPools(
      {
        data: [poolItem({ baseMint: SOL, quoteMint: USDC, basePrice: "150", quotePrice: "1.001" })],
      },
      USDC,
    );
    expect(parsed?.[0]?.priceUsd).toBe(1.001);
  });

  it("returns null on malformed outer envelope", () => {
    expect(parseTokenPools({ data: "bad" }, SOL)).toBeNull();
    expect(parseTokenPools(null, SOL)).toBeNull();
  });
});

describe("parsePoolTrades", () => {
  it("parses buy/sell sides, derives priceUsd from volume & amount, and skips anomalous rows", () => {
    const parsed = parsePoolTrades(
      {
        data: [
          tradeItem({
            tx_hash: "sig-buy",
            block_timestamp: "2026-12-11T10:00:05Z",
            from_token_address: USDC,
            to_token_address: SOL,
            from_token_amount: "305",
            to_token_amount: "2",
            volume_in_usd: "305",
          }),
          tradeItem({
            tx_hash: "sig-sell",
            block_timestamp: "2026-12-11T10:01:05Z",
            from_token_address: SOL,
            to_token_address: USDC,
            from_token_amount: "4",
            to_token_amount: "600",
            volume_in_usd: "600",
          }),
          tradeItem({ tx_hash: "sig-bad", is_anomalous: true }),
          tradeItem({
            tx_hash: "sig-no-vol",
            block_timestamp: "2026-12-11T09:59:00Z",
            volume_in_usd: null,
          }),
        ],
      },
      SOL,
      SOL_POOL,
    );

    expect(parsed).toEqual([
      {
        txHash: "sig-sell",
        blockTime: Date.parse("2026-12-11T10:01:05Z"),
        side: "sell",
        volumeUsd: 600,
        priceUsd: 150,
        fromAmount: "4",
        toAmount: "600",
        poolAddress: SOL_POOL,
      },
      {
        txHash: "sig-buy",
        blockTime: Date.parse("2026-12-11T10:00:05Z"),
        side: "buy",
        volumeUsd: 305,
        priceUsd: 152.5,
        fromAmount: "305",
        toAmount: "2",
        poolAddress: SOL_POOL,
      },
      {
        txHash: "sig-no-vol",
        blockTime: Date.parse("2026-12-11T09:59:00Z"),
        side: "buy",
        volumeUsd: null,
        priceUsd: null,
        fromAmount: "305",
        toAmount: "2",
        poolAddress: SOL_POOL,
      },
    ]);
  });

  it("returns null on malformed payload", () => {
    expect(parsePoolTrades({ data: [{}] }, SOL, SOL_POOL)).toBeNull();
    expect(parsePoolTrades({}, SOL, SOL_POOL)).toBeNull();
  });
});

describe("createPoolsService", () => {
  it("caches pools and trades in memory via SWR and discovers pool for unpinned mints", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const poolsUrl = `GET ${GECKOTERMINAL_BASE_URL}/networks/solana/tokens/${CUSTOM_MINT}/pools?page=1&sort=h24_volume_usd_desc`;
    const tradesUrl = `GET ${GECKOTERMINAL_BASE_URL}/networks/solana/pools/${POOL_B}/trades`;

    const fx = fixtureFetch({
      [poolsUrl]: {
        json: {
          data: [
            poolItem({
              address: POOL_B,
              baseMint: CUSTOM_MINT,
              quoteMint: USDC,
              name: "TOK / USDC",
            }),
          ],
        },
      },
      [tradesUrl]: {
        json: {
          data: [
            tradeItem({
              tx_hash: "sig-custom",
              from_token_address: USDC,
              to_token_address: CUSTOM_MINT,
              from_token_amount: "100",
              to_token_amount: "50",
              volume_in_usd: "100",
            }),
          ],
        },
      },
    });

    const service = createPoolsService({
      coingecko: unwiredCoinGecko(clock),
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
    });

    const p1 = await service.pools(CUSTOM_MINT);
    expect(p1.pools).toHaveLength(1);
    expect(p1.source).toBe("geckoterminal");
    clock.advance(POOLS_FRESH_MS - 1);
    await service.pools(CUSTOM_MINT);
    expect(fx.calls.filter((c) => c.key === poolsUrl)).toHaveLength(1);

    const t1 = await service.trades(CUSTOM_MINT);
    expect(t1.poolAddress).toBe(POOL_B);
    expect(t1.trades).toHaveLength(1);
    expect(t1.trades[0]?.priceUsd).toBe(2);

    clock.advance(TRADES_FRESH_MS - 1);
    await service.trades(CUSTOM_MINT);
    expect(fx.calls.filter((c) => c.key === tradesUrl)).toHaveLength(1);
  });

  it("handles 404 as empty pools and throws ApiError(upstream_unavailable) on errors/timeouts", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    const notFoundUrl = `GET ${GECKOTERMINAL_BASE_URL}/networks/solana/tokens/${CUSTOM_MINT}/pools?page=1&sort=h24_volume_usd_desc`;
    const failingUrl = `GET ${GECKOTERMINAL_BASE_URL}/networks/solana/tokens/${SOL}/pools?page=1&sort=h24_volume_usd_desc`;
    const slowTradesUrl = `GET ${GECKOTERMINAL_BASE_URL}/networks/solana/pools/${SOL_POOL}/trades`;

    const fx = fixtureFetch({
      [notFoundUrl]: { status: 404, body: "not found" },
      [failingUrl]: { status: 500, body: "boom" },
      [slowTradesUrl]: (req) =>
        new Promise<Response>((_resolve, reject) => {
          req.signal.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    });

    const service = createPoolsService({
      coingecko: unwiredCoinGecko(clock),
      fetch: fx.fetch,
      cache,
      clock,
      timers,
      tokens: REVIEWED_TOKENS,
      timeoutMs: 1_000,
    });

    const empty = await service.pools(CUSTOM_MINT);
    expect(empty.pools).toEqual([]);

    await expect(service.pools(SOL)).rejects.toMatchObject({
      name: "ApiError",
      code: "upstream_unavailable",
    } satisfies Partial<ApiError>);

    const pendingTrades = service.trades(SOL);
    timers.tick(1_000);
    await expect(pendingTrades).rejects.toMatchObject({
      name: "ApiError",
      code: "upstream_unavailable",
      detail: { reason: "timeout" },
    });
  });
});
