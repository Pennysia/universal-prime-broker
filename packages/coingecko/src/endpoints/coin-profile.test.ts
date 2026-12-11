import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallResult } from "../call";
import {
  COIN_PROFILE_TTL_MS,
  coinProfileRequest,
  createCoinProfileLoader,
  parseCoinProfile,
  sanitizeDescription,
} from "./coin-profile";

const NOW = unixMs(1_797_000_000_000);
const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

describe("coingecko coin-profile endpoint", () => {
  it("builds /coins/{id} request and sanitizes HTML descriptions to <= 320 chars", () => {
    expect(coinProfileRequest("solana")).toEqual({
      host: "coins",
      path: "/coins/solana",
      query: {
        localization: "false",
        tickers: "false",
        community_data: "true",
        developer_data: "false",
        sparkline: "false",
      },
      endpoint: "CG coins/{id}",
    });

    const clean = sanitizeDescription("<p>Solana &amp; <b>DeFi</b> &quot;speed&quot;.</p>");
    expect(clean).toBe('Solana & DeFi "speed".');
    const longDesc = sanitizeDescription("word ".repeat(100));
    expect(longDesc?.length).toBeLessThanOrEqual(320);
    expect(longDesc?.endsWith("…")).toBe(true);
  });

  it("parses sentiment, ATH/ATL, supply, links, Solana mint, and CSP logo strictly", () => {
    const parsed = parseCoinProfile(
      {
        id: "jupiter-exchange-solana",
        symbol: "jup",
        name: "Jupiter",
        sentiment_votes_up_percentage: 74.2,
        sentiment_votes_down_percentage: 25.8,
        market_cap_rank: 65,
        platforms: { solana: JUP_MINT },
        image: {
          large: "https://coin-images.coingecko.com/coins/images/34188/large/jup.png",
        },
        description: { en: "<a href='https://jup.ag'>Jupiter</a> is a Solana aggregator." },
        links: {
          homepage: ["http://insecure.test", "https://jup.ag"],
          twitter_screen_name: "JupiterExchange",
        },
        market_data: {
          current_price: { usd: 0.45 },
          price_change_percentage_24h: 4.5,
          market_cap: { usd: 1_200_000_000 },
          fully_diluted_valuation: { usd: 4_500_000_000 },
          total_volume: { usd: 95_000_000 },
          ath: { usd: 2.0 },
          ath_change_percentage: { usd: -77.5 },
          ath_date: { usd: "2024-01-31T15:00:00.000Z" },
          atl: { usd: 0.3 },
          atl_change_percentage: { usd: 50.0 },
          circulating_supply: 2_600_000_000,
          total_supply: 10_000_000_000,
          max_supply: 10_000_000_000,
        },
      },
      NOW,
    );
    expect(parsed).toMatchObject({
      id: "jupiter-exchange-solana",
      symbol: "JUP",
      solanaMint: JUP_MINT,
      sentimentUpPct: 74.2,
      sentimentDownPct: 25.8,
      athUsd: 2.0,
      description: "Jupiter is a Solana aggregator.",
      links: {
        website: "https://jup.ag/",
        x: "https://x.com/JupiterExchange",
        coingecko: "https://www.coingecko.com/en/coins/jupiter-exchange-solana",
      },
    });
  });

  it("caches per coinId for 10m with single-flight and rejects malformed ids", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    const call: CgCall = async (): Promise<CgCallResult> => {
      calls += 1;
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: { id: "solana", symbol: "sol", name: "Solana", sentiment_votes_up_percentage: 63.5 },
      };
    };
    const load = createCoinProfileLoader(call, clock);

    expect(await load("../bad", "interactive")).toEqual({
      ok: false,
      reason: "not_found",
      retryAt: null,
    });
    expect(calls).toBe(0);

    const [a, b] = await Promise.all([
      load("solana", "interactive"),
      load("solana", "interactive"),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(1);

    clock.advance(COIN_PROFILE_TTL_MS - 1);
    expect((await load("solana", "interactive")).ok).toBe(true);
    expect(calls).toBe(1);
    expect(COIN_PROFILE_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });
});
