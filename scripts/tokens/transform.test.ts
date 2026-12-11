import { describe, expect, it } from "vitest";
import { REVIEWED } from "./inputs";
import {
  type CoinFacts,
  type MintFacts,
  type PoolFacts,
  parseCoin,
  parseMintAccount,
  parsePools,
  ReviewError,
  reviewedList,
  reviewToken,
} from "./transform";

// Constructed inputs (hand-made shapes, no captured CoinGecko or GeckoTerminal data).
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = "So11111111111111111111111111111111111111112";
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const OTHER_POOL = "11111111111111111111111111111112";
const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const LOGO = "https://coin-images.coingecko.com/coins/images/1/large/x.png";

const input = { symbol: "USDC", name: "USD Coin", coingeckoId: "usd-coin" };
const coin: CoinFacts = { symbol: "usdc", solanaMint: USDC, solanaDecimals: 6, imageUrl: LOGO };
const account: MintFacts = { owner: SPL, decimals: 6, initialized: true };
const pools: PoolFacts[] = [{ address: POOL, baseMint: SOL, quoteMint: USDC, volume24hUsd: null }];

function mintData(decimals: number, initialized: boolean, length = 82): string {
  const bytes = new Uint8Array(length);
  bytes[44] = decimals;
  bytes[45] = initialized ? 1 : 0;
  return Buffer.from(bytes).toString("base64");
}

describe("parsers", () => {
  it("parseCoin reads the Solana platform, decimals and logo", () => {
    const json = {
      symbol: "usdc",
      platforms: { solana: USDC, ethereum: "0x0" },
      detail_platforms: { solana: { decimal_place: 6, contract_address: USDC } },
      image: { large: LOGO },
    };
    expect(parseCoin(json)).toEqual(coin);
  });

  it("parseCoin keeps a native coin's missing mint as null", () => {
    const json = { symbol: "sol", platforms: { "": "" }, detail_platforms: {}, image: {} };
    expect(parseCoin(json)).toEqual({
      symbol: "sol",
      solanaMint: null,
      solanaDecimals: null,
      imageUrl: null,
    });
    expect(() => parseCoin({})).toThrow(ReviewError);
  });

  it("parseMintAccount reads decimals at 44 and the initialized flag at 45", () => {
    const value = { owner: SPL, data: [mintData(9, true), "base64"] };
    expect(parseMintAccount(value)).toEqual({ owner: SPL, decimals: 9, initialized: true });
    expect(() => parseMintAccount(null)).toThrow(ReviewError);
    expect(() => parseMintAccount({ owner: SPL, data: [mintData(9, true, 40), "base64"] })).toThrow(
      ReviewError,
    );
  });

  it("parsePools keeps pools with both sides named, in order", () => {
    const pool = (address: string, base: string, quote: string) => ({
      attributes: { address },
      relationships: {
        base_token: { data: { id: `solana_${base}` } },
        quote_token: { data: { id: `solana_${quote}` } },
      },
    });
    const json = { data: [pool(POOL, SOL, USDC), { attributes: { address: OTHER_POOL } }] };
    expect(parsePools(json)).toEqual(pools);
    expect(() => parsePools({})).toThrow(ReviewError);
  });

  it("parsePools reads the 24 h volume in whole dollars", () => {
    const json = {
      data: [
        {
          attributes: { address: POOL, volume_usd: { h24: "64596444.2848" } },
          relationships: {
            base_token: { data: { id: `solana_${SOL}` } },
            quote_token: { data: { id: `solana_${USDC}` } },
          },
        },
      ],
    };
    expect(parsePools(json)[0]?.volume24hUsd).toBe(64_596_444n);
  });

  it("reviewToken pins the pool that trades most, not the first listed", () => {
    const quiet = { address: OTHER_POOL, baseMint: USDC, quoteMint: SOL, volume24hUsd: 3_000_000n };
    const busy = { address: POOL, baseMint: SOL, quoteMint: USDC, volume24hUsd: 64_000_000n };
    expect(reviewToken(input, coin, account, [quiet, busy]).referencePool).toBe(POOL);
    expect(reviewToken(input, coin, account, [busy, quiet]).referencePool).toBe(POOL);
  });
});

describe("reviewToken", () => {
  it("cross-checks the sources into a TokenInfo", () => {
    expect(reviewToken(input, coin, account, pools)).toEqual({
      mint: USDC,
      symbol: "USDC",
      name: "USD Coin",
      decimals: 6,
      program: "spl-token",
      coingeckoId: "usd-coin",
      logoUrl: LOGO,
      referencePool: POOL,
    });
  });

  it("uses a pinned mint when CoinGecko lists none", () => {
    const sol = { symbol: "SOL", name: "Solana", coingeckoId: "solana", mint: SOL };
    const native = { symbol: "sol", solanaMint: null, solanaDecimals: null, imageUrl: null };
    const token = reviewToken(sol, native, { ...account, decimals: 9 }, pools);
    expect(token.mint).toBe(SOL);
    expect(token.logoUrl).toBeNull();
  });

  it("drops a logo from a host the CSP does not allow", () => {
    const elsewhere = { ...coin, imageUrl: "https://example.com/usdc.png" };
    expect(reviewToken(input, elsewhere, account, pools).logoUrl).toBeNull();
  });

  it.each<[string, () => unknown, RegExp]>([
    ["decimals", () => reviewToken(input, coin, { ...account, decimals: 9 }, pools), /decimals/],
    ["symbol", () => reviewToken(input, { ...coin, symbol: "usdt" }, account, pools), /symbol/],
    ["program", () => reviewToken(input, coin, { ...account, owner: SOL }, pools), /owned by/],
    [
      "initialization",
      () => reviewToken(input, coin, { ...account, initialized: false }, pools),
      /not initialized/,
    ],
    [
      "pools",
      () => reviewToken(input, coin, account, [{ address: POOL, baseMint: SOL, quoteMint: SOL }]),
      /no GeckoTerminal pool/,
    ],
    [
      "no mint",
      () => reviewToken(input, { ...coin, solanaMint: null }, account, pools),
      /no Solana mint/,
    ],
    [
      "pinned mint",
      () => reviewToken({ ...input, mint: SOL }, coin, account, pools),
      /pinned mint/,
    ],
  ])("fails when the sources disagree on %s", (_name, run, message) => {
    expect(run).toThrow(ReviewError);
    expect(run).toThrow(message);
  });

  it("reports every disagreement at once", () => {
    const run = () => reviewToken(input, { ...coin, symbol: "x" }, { ...account, decimals: 9 }, []);
    expect(run).toThrow(/symbol.*decimals.*pool/);
  });

  it("refuses a list with a mint twice", () => {
    const token = reviewToken(input, coin, account, pools);
    expect(reviewedList([token])).toEqual([token]);
    expect(() => reviewedList([token, token])).toThrow(/duplicate mint/);
  });

  it("the reviewed inputs are ten distinct tokens", () => {
    expect(REVIEWED).toHaveLength(10);
    expect(new Set(REVIEWED.map((r) => r.coingeckoId)).size).toBe(10);
  });
});
