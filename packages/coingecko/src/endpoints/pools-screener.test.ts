import { mint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallRequest, CgCallResult } from "../call";
import {
  createSolanaPoolScreenerLoader,
  POOL_SCREENER_TTL_MS,
  parseScreenedSolanaPools,
  solanaPoolScreenerRequest,
} from "./pools-screener";

const NOW = unixMs(1_797_000_000_000);
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("coingecko solana pools screener endpoint", () => {
  it("builds normalized /onchain/pools/megafilter query restricted to Solana with allowlisted filters", () => {
    const req = solanaPoolScreenerRequest({
      sort: "pool_created_at_desc",
      dexes: ["orca", "raydium", "orca"],
      fdvUsdMin: 10_000.9,
      fdvUsdMax: 5_000_000,
      reserveUsdMin: 25_000,
      volume24hUsdMin: 50_000,
      poolCreatedHourMax: 24,
      txCount24hMin: 200,
      checks: ["on_coingecko", "good_gt_score", "has_social"],
      quoteTokenAddresses: [mint(USDC_MINT), mint(SOL_MINT), mint(USDC_MINT)],
      page: 2,
    });

    expect(req).toEqual({
      host: "onchain",
      path: "/pools/megafilter",
      query: {
        networks: "solana",
        sort: "pool_created_at_desc",
        page: "2",
        dexes: "orca,raydium",
        checks: "good_gt_score,has_social,on_coingecko",
        quote_token_addresses: `${USDC_MINT},${SOL_MINT}`,
        fdv_usd_min: "10000",
        fdv_usd_max: "5000000",
        reserve_in_usd_min: "25000",
        h24_volume_usd_min: "50000",
        pool_created_hour_max: "24",
        tx_count_min: "200",
        tx_count_duration: "24h",
      },
      endpoint: "CG onchain/pools/megafilter",
    });

    const trendReq = solanaPoolScreenerRequest({ sort: "h1_trending" });
    expect(trendReq.query?.["sort"]).toBe("h1_trending");

    // Defaults, sub-1 floors, and invalid values fall back safely without orphan duration params.
    const def = solanaPoolScreenerRequest({
      page: 99,
      fdvUsdMin: -10,
      poolCreatedHourMax: 0.5,
      txCount24hMin: 0.4,
      buys24hMin: -5,
    });
    expect(def.query).toEqual({
      networks: "solana",
      sort: "h24_volume_usd_desc",
      page: "1",
    });
  });

  it("parses multi-timeframe pool metrics, keeps missing values null, and fails closed on bad payload", () => {
    const parsed = parseScreenedSolanaPools({
      data: [
        {
          attributes: {
            address: POOL_ADDR,
            name: "SOL / USDC",
            base_token_price_usd: "184.5",
            fdv_usd: "90000000000",
            market_cap_usd: "85000000000",
            reserve_in_usd: "42000000",
            pool_created_at: "2025-02-01T12:00:00Z",
            price_change_percentage: { m5: "0.4", h1: "1.8", h6: "-0.5", h24: "5.2" },
            volume_usd: { h1: "18500000", h24: "210000000" },
            transactions: {
              h1: { buys: 420, sells: 380 },
              h24: { buys: 9500, sells: 8200, buyers: 4100, sellers: 3600 },
            },
          },
          relationships: {
            dex: { data: { id: "orca" } },
            base_token: { data: { id: `solana_${SOL_MINT}` } },
            quote_token: { data: { id: `solana_${USDC_MINT}` } },
          },
        },
        {
          attributes: { address: "not-a-mint", name: "Bad" },
        },
      ],
    });

    expect(parsed).toEqual([
      {
        poolAddress: POOL_ADDR,
        name: "SOL / USDC",
        dex: "orca",
        priceUsd: 184.5,
        change5mPct: 0.4,
        change1hPct: 1.8,
        change6hPct: -0.5,
        change24hPct: 5.2,
        volume1hUsd: 18_500_000,
        volume24hUsd: 210_000_000,
        reserveUsd: 42_000_000,
        fdvUsd: 90_000_000_000,
        marketCapUsd: 85_000_000_000,
        buys1h: 420,
        sells1h: 380,
        buys24h: 9500,
        sells24h: 8200,
        buyers24h: 4100,
        sellers24h: 3600,
        poolCreatedAt: "2025-02-01T12:00:00Z",
        baseTokenMint: SOL_MINT,
        quoteTokenMint: USDC_MINT,
      },
    ]);
    expect(parseScreenedSolanaPools(null)).toBeNull();
    expect(parseScreenedSolanaPools({})).toBeNull();
  });

  it("caches per canonical filter key for 5m, deduplicates single-flight, and never caches failures", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let fail = true;
    const requests: CgCallRequest[] = [];

    const call: CgCall = async (req): Promise<CgCallResult> => {
      calls += 1;
      requests.push(req);
      if (fail) return { ok: false, reason: "unreachable", retryAt: null, errorCode: null };
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          data: [
            {
              attributes: { address: POOL_ADDR, name: "SOL / USDC" },
              relationships: { base_token: { data: { id: `solana_${SOL_MINT}` } } },
            },
          ],
        },
      };
    };

    const loader = createSolanaPoolScreenerLoader(call, clock);
    expect((await loader.screen({ dexes: ["raydium"] })).ok).toBe(false);
    expect(calls).toBe(1);

    fail = false;
    const [a, b] = await Promise.all([
      loader.screen({ dexes: ["orca", "raydium"] }),
      loader.screen({ dexes: ["raydium", "orca"] }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(2);

    // Different filter key fetches separately.
    const c = await loader.screen({ checks: ["good_gt_score"] });
    expect(c.ok).toBe(true);
    expect(calls).toBe(3);

    clock.advance(POOL_SCREENER_TTL_MS - 1_000);
    expect((await loader.screen({ dexes: ["orca", "raydium"] })).ok).toBe(true);
    expect(calls).toBe(3);

    clock.advance(2_000);
    expect((await loader.screen({ dexes: ["orca", "raydium"] })).ok).toBe(true);
    expect(calls).toBe(4);
    expect(requests[1]?.query?.["dexes"]).toBe("orca,raydium");
  });
});
