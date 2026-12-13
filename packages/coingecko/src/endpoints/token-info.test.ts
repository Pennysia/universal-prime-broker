import { mint as toMint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallResult } from "../call";
import {
  createSolanaTokenInfoLoader,
  parseSolanaTokenInfo,
  solanaTokenInfoRequest,
  TOKEN_INFO_TTL_MS,
} from "./token-info";

const NOW = unixMs(1_797_000_000_000);
const JUP_MINT = toMint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");

describe("coingecko solana onchain token info endpoint", () => {
  it("builds /onchain/networks/solana/tokens/{mint}/info request", () => {
    expect(solanaTokenInfoRequest(JUP_MINT)).toEqual({
      host: "onchain",
      path: `/networks/solana/tokens/${JUP_MINT}/info`,
      query: {},
      endpoint: "CG solana/token/info",
    });
  });

  it("parses GT Score breakdown, authority flags, holder distribution, and safe links", () => {
    const parsed = parseSolanaTokenInfo(
      JUP_MINT,
      {
        data: {
          attributes: {
            name: "Jupiter",
            symbol: "jup",
            decimals: 6,
            coingecko_coin_id: "jupiter-exchange-solana",
            gt_score: 91.45,
            gt_score_details: {
              pool: 95,
              transaction: 92,
              creation: 88,
              info: 100,
              holders: 82.25,
            },
            mint_authority: "no",
            freeze_authority: "no",
            is_honeypot: "no",
            holders: {
              count: 615_420,
              distribution_percentage: {
                top_10: "34.12",
                "11_20": "12.5",
                "21_40": "9.1",
                rest: "44.28",
              },
            },
            image_url: "https://coin-images.coingecko.com/coins/images/34188/large/jup.png",
            websites: ["https://jup.ag", "javascript:alert(1)", "http://insecure.example"],
            twitter_handle: "@JupiterExchange",
            telegram_handle: "jup_ag",
            discord_url: "https://discord.gg/jup",
            description: "<p>Solana swap aggregator &amp; routing.</p>",
          },
        },
      },
      NOW,
    );

    expect(parsed).toEqual({
      mint: JUP_MINT,
      name: "Jupiter",
      symbol: "JUP",
      decimals: 6,
      coingeckoCoinId: "jupiter-exchange-solana",
      gtScore: 91.45,
      gtScoreDetails: {
        pool: 95,
        transaction: 92,
        creation: 88,
        info: 100,
        holders: 82.25,
      },
      mintAuthority: "no",
      freezeAuthority: "no",
      isHoneypot: "no",
      holdersCount: 615_420,
      holderDistribution: {
        top10Pct: 34.12,
        next10Pct: 12.5,
        next20Pct: 9.1,
        restPct: 44.28,
      },
      imageUrl: "https://coin-images.coingecko.com/coins/images/34188/large/jup.png",
      websites: ["https://jup.ag/"],
      twitterHandle: "JupiterExchange",
      telegramHandle: "jup_ag",
      discordUrl: "https://discord.gg/jup",
      description: "Solana swap aggregator & routing.",
      observedAt: NOW,
    });

    expect(parseSolanaTokenInfo(JUP_MINT, {}, NOW)).toBeNull();
    expect(parseSolanaTokenInfo(JUP_MINT, null, NOW)).toBeNull();
  });

  it("caches for 10m TTL, deduplicates single-flight, rejects invalid mints, never caches failures", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let fail = true;

    const call: CgCall = async (): Promise<CgCallResult> => {
      calls += 1;
      if (fail) return { ok: false, reason: "rate_limited", retryAt: null, errorCode: null };
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          data: {
            attributes: {
              symbol: "JUP",
              gt_score: 88,
              mint_authority: "yes",
              freeze_authority: "no",
            },
          },
        },
      };
    };

    const loader = createSolanaTokenInfoLoader(call, clock);

    // Invalid mint fails immediately with zero upstream calls.
    const invalid = await loader.load("bad-mint" as typeof JUP_MINT);
    expect(invalid.ok).toBe(false);
    expect(calls).toBe(0);

    // Failure is not cached.
    expect((await loader.load(JUP_MINT)).ok).toBe(false);
    expect(calls).toBe(1);

    fail = false;
    const [a, b] = await Promise.all([loader.load(JUP_MINT), loader.load(JUP_MINT)]);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok) expect(a.value.mintAuthority).toBe("yes");
    expect(calls).toBe(2);

    clock.advance(TOKEN_INFO_TTL_MS - 1_000);
    expect((await loader.load(JUP_MINT)).ok).toBe(true);
    expect(calls).toBe(2);

    clock.advance(2_000);
    expect((await loader.load(JUP_MINT)).ok).toBe(true);
    expect(calls).toBe(3);
  });
});
