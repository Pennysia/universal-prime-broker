import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallRequest, CgCallResult } from "../call";
import {
  createSolanaPoolsMegafilterLoader,
  POOLS_MEGAFILTER_TTL_MS,
  parseSolanaPoolsMegafilter,
  solanaPoolsMegafilterRequest,
} from "./pools-megafilter";

const NOW = unixMs(1_797_000_000_000);
const POOL_ADDR = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const SOL_MINT = "So11111111111111111111111111111111111111112";

describe("coingecko solana pools megafilter endpoint", () => {
  it("builds onchain /pools/megafilter request with Solana 24h volume sort", () => {
    expect(solanaPoolsMegafilterRequest()).toEqual({
      host: "onchain",
      path: "/pools/megafilter",
      query: {
        networks: "solana",
        sort: "h24_volume_usd_desc",
        page: "1",
      },
      endpoint: "CG onchain/pools/megafilter",
    });
  });

  it("parses up to 20 Solana DEX pools, skips invalid addresses, and keeps missing values null", () => {
    const validRow = (i: number) => ({
      id: `solana_${POOL_ADDR}`,
      type: "pool",
      attributes: {
        address: POOL_ADDR,
        name: `SOL / USDC #${i}`,
        base_token_price_usd: "185.42",
        fdv_usd: "88000000000",
        reserve_in_usd: "45000000.5",
        price_change_percentage: { h24: "4.12" },
        volume_usd: { h24: "320000000" },
        transactions: { h24: { buys: 12_400, sells: 11_800 } },
      },
      relationships: {
        dex: { data: { id: "orca" } },
        base_token: { data: { id: `solana_${SOL_MINT}` } },
      },
    });

    const parsed = parseSolanaPoolsMegafilter({
      data: [
        validRow(1),
        {
          attributes: {
            address: POOL_ADDR,
            name: "Sparse Pool",
          },
          relationships: {},
        },
        {
          attributes: {
            address: "invalid-address",
            name: "Bad Pool",
          },
        },
      ],
    });

    expect(parsed).toEqual([
      {
        poolAddress: POOL_ADDR,
        name: "SOL / USDC #1",
        dex: "orca",
        priceUsd: 185.42,
        change24hPct: 4.12,
        volume24hUsd: 320_000_000,
        reserveUsd: 45_000_000.5,
        fdvUsd: 88_000_000_000,
        buys24h: 12_400,
        sells24h: 11_800,
        baseTokenMint: SOL_MINT,
      },
      {
        poolAddress: POOL_ADDR,
        name: "Sparse Pool",
        dex: null,
        priceUsd: null,
        change24hPct: null,
        volume24hUsd: null,
        reserveUsd: null,
        fdvUsd: null,
        buys24h: null,
        sells24h: null,
        baseTokenMint: null,
      },
    ]);

    // Caps at 20 pools.
    const many = parseSolanaPoolsMegafilter({
      data: Array.from({ length: 25 }, (_, i) => validRow(i)),
    });
    expect(many).toHaveLength(20);

    // Fails closed on malformed response.
    expect(parseSolanaPoolsMegafilter({})).toBeNull();
    expect(parseSolanaPoolsMegafilter(null)).toBeNull();
  });

  it("caches for 5m TTL, deduplicates single-flight, never caches failures, and honors abort", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let shouldFail = true;
    const seen: CgCallRequest[] = [];

    const call: CgCall = async (req): Promise<CgCallResult> => {
      calls += 1;
      seen.push(req);
      if (shouldFail) {
        return { ok: false, reason: "unreachable", retryAt: null, errorCode: null };
      }
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          data: [
            {
              attributes: {
                address: POOL_ADDR,
                name: "SOL / USDC",
                base_token_price_usd: "180.0",
                volume_usd: { h24: "120000000" },
              },
              relationships: {
                dex: { data: { id: "raydium" } },
                base_token: { data: { id: `solana_${SOL_MINT}` } },
              },
            },
          ],
        },
      };
    };

    const loader = createSolanaPoolsMegafilterLoader(call, clock);

    const aborted = new AbortController();
    aborted.abort();
    expect(await loader.load(aborted.signal)).toEqual({
      ok: false,
      reason: "unreachable",
      retryAt: null,
    });
    expect(calls).toBe(0);

    // Failures are never cached.
    const failed = await loader.load();
    expect(failed.ok).toBe(false);
    expect(calls).toBe(1);

    shouldFail = false;
    const [a, b] = await Promise.all([loader.load(), loader.load()]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(2);

    clock.advance(POOLS_MEGAFILTER_TTL_MS - 1_000);
    const cached = await loader.load();
    expect(cached.ok).toBe(true);
    expect(calls).toBe(2);

    clock.advance(2_000);
    const refreshed = await loader.load("interactive");
    expect(refreshed.ok).toBe(true);
    expect(calls).toBe(3);
    expect(seen[0]?.path).toBe("/pools/megafilter");
  });
});
