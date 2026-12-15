import { secret } from "@upb/config/secret";
import { describe, expect, it } from "vitest";
import {
  fetchTokensXyzCatalog,
  isVerifiedEcosystemCoin,
  parseTokensXyzCatalog,
} from "./tokens-xyz-catalog";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const POPCAT_MINT = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const SCAM_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

describe("tokens.xyz v2 catalog loader", () => {
  it("returns empty without calling fetch when TOKENS_XYZ_API_KEY is unset", async () => {
    let called = false;
    const res = await fetchTokensXyzCatalog({
      apiKey: null,
      fetchFn: async () => {
        called = true;
        return new Response("{}");
      },
    });
    expect(called).toBe(false);
    expect(res.tokens).toEqual([]);
    expect(res.verifiedMints.size).toBe(0);
    expect(res.flaggedMints.size).toBe(0);
  });

  it("parses curated tokens, enforces base58 mints & CSP logos, and separates advisories", () => {
    const parsed = parseTokensXyzCatalog({
      tokens: [
        {
          mint: POPCAT_MINT,
          symbol: "popcat",
          name: "Popcat",
          decimals: 9,
          logoURI: "https://assets.tokens.xyz/logos/popcat.png",
          verified: true,
          rank: 120,
          advisory: null,
          lists: ["majors"],
        },
        {
          mint: SCAM_MINT,
          symbol: "bad",
          name: "Flagged Token",
          decimals: 6,
          logoURI: "https://evil.example.com/logo.png",
          verified: true,
          advisory: { status: "caution", reason: "freeze authority" },
          lists: ["majors"],
        },
        {
          mint: "not-a-valid-mint",
          symbol: "NOPE",
          name: "Invalid",
          verified: true,
        },
      ],
    });

    expect(parsed.tokens).toHaveLength(2);
    expect(parsed.tokens[0]).toMatchObject({
      mint: POPCAT_MINT,
      symbol: "POPCAT",
      logoUrl: "https://assets.tokens.xyz/logos/popcat.png",
      verified: true,
      flagged: false,
    });
    expect(parsed.tokens[1]).toMatchObject({
      mint: SCAM_MINT,
      logoUrl: null,
      verified: false,
      flagged: true,
    });
    expect(parsed.verifiedMints.has(POPCAT_MINT)).toBe(true);
    expect(parsed.flaggedMints.has(SCAM_MINT)).toBe(true);
    expect(parsed.verifiedMints.has(SCAM_MINT)).toBe(false);
  });

  it("sends x-api-key header and fails closed on upstream error", async () => {
    let seenHeader: string | null = null;
    let seenUrl = "";
    const okRes = await fetchTokensXyzCatalog({
      apiKey: secret("test-tokens-xyz-key-123456"),
      fetchFn: async (input, init) => {
        seenUrl = String(input);
        seenHeader = new Headers(init?.headers).get("x-api-key");
        return new Response(
          JSON.stringify({
            tokens: [{ mint: SOL_MINT, symbol: "SOL", name: "Solana", verified: true }],
          }),
          { status: 200 },
        );
      },
    });
    expect(seenUrl).toContain("api.tokens.xyz/v2/lists/tokens?lists=");
    expect(seenHeader).toBe("test-tokens-xyz-key-123456");
    expect(okRes.tokens).toHaveLength(1);

    const errRes = await fetchTokensXyzCatalog({
      apiKey: secret("test-tokens-xyz-key-123456"),
      fetchFn: async () => new Response("unauthorized", { status: 401 }),
    });
    expect(errRes.tokens).toEqual([]);
  });

  it("verifies established CoinGecko coins while leaving long-tail and flagged coins unverified", () => {
    expect(
      isVerifiedEcosystemCoin({
        mint: POPCAT_MINT,
        logoUrl: "https://coin-images.coingecko.com/coins/images/1/large/popcat.png",
        marketCapRank: 180,
        marketCapUsd: 400_000_000,
        volume24hUsd: 50_000_000,
      }),
    ).toBe(true);

    expect(
      isVerifiedEcosystemCoin({
        mint: POPCAT_MINT,
        logoUrl: "https://coin-images.coingecko.com/coins/images/1/large/small.png",
        marketCapRank: 3_200,
        marketCapUsd: 600_000,
        volume24hUsd: 12_000,
      }),
    ).toBe(false);

    expect(
      isVerifiedEcosystemCoin({
        mint: SCAM_MINT,
        logoUrl: "https://coin-images.coingecko.com/coins/images/1/large/x.png",
        marketCapRank: 50,
        marketCapUsd: 900_000_000,
        volume24hUsd: 100_000_000,
        flaggedMints: new Set([SCAM_MINT]),
      }),
    ).toBe(false);
  });
});
