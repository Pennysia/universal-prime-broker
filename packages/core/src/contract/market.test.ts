import { describe, expect, it } from "vitest";
import { lamports, mint, raw, unixMs, wallet } from "../model/amount";
import { BalancesQuerySchema, WalletBalancesSchema } from "./balances";
import { decode, encode, parseWire } from "./codec";
import { MarketSnapshotSchema, TokenMarketSchema } from "./market";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const OWNER = "11111111111111111111111111111111";

function tokenMarket(overrides: Record<string, unknown> = {}) {
  return {
    mint: SOL,
    priceUsd: 152.4,
    change1hPct: 0.45,
    change24hPct: -2.1,
    change7dPct: 8.75,
    marketCapUsd: 72_000_000_000,
    volume24hUsd: 3_400_000_000,
    high24hUsd: 158.0,
    low24hUsd: 149.2,
    sparkline7d: [140.1, 145.2, 152.4],
    observedAt: 1_765_400_000_000,
    ...overrides,
  };
}

describe("TokenMarketSchema and MarketSnapshotSchema", () => {
  it.each<[string, Record<string, unknown>, boolean]>([
    ["complete token market", {}, true],
    [
      "all optional market fields null",
      {
        priceUsd: null,
        change1hPct: null,
        change24hPct: null,
        change7dPct: null,
        marketCapUsd: null,
        volume24hUsd: null,
        high24hUsd: null,
        low24hUsd: null,
        sparkline7d: null,
        observedAt: null,
      },
      true,
    ],
    ["bad mint", { mint: "SOL" }, false],
    ["non-finite priceUsd (NaN)", { priceUsd: Number.NaN }, false],
    ["non-finite change24hPct (Infinity)", { change24hPct: Number.POSITIVE_INFINITY }, false],
    ["non-finite sparkline entry", { sparkline7d: [1, Number.NaN] }, false],
    ["string priceUsd", { priceUsd: "152.4" }, false],
    ["negative observedAt", { observedAt: -1 }, false],
  ])("%s", (_name, overrides, valid) => {
    expect(parseWire(TokenMarketSchema, tokenMarket(overrides)).ok).toBe(valid);
  });

  it("round-trips a MarketSnapshot and accepts source: null", () => {
    const snapshot = {
      tokens: [
        {
          mint: mint(SOL),
          priceUsd: 152.4,
          change1hPct: 0.45,
          change24hPct: -2.1,
          change7dPct: 8.75,
          marketCapUsd: 72_000_000_000,
          volume24hUsd: 3_400_000_000,
          high24hUsd: 158.0,
          low24hUsd: 149.2,
          sparkline7d: [140.1, 145.2, 152.4],
          observedAt: unixMs(1_765_400_000_000),
        },
      ],
      fetchedAt: unixMs(1_765_400_010_000),
      source: "coingecko" as const,
    };
    const encoded = encode(MarketSnapshotSchema, snapshot);
    const decoded = decode(MarketSnapshotSchema, encoded);
    expect(decoded).toEqual({ ok: true, value: snapshot });

    const degraded = parseWire(MarketSnapshotSchema, {
      tokens: [],
      fetchedAt: 1_765_400_010_000,
      source: null,
    });
    expect(degraded.ok).toBe(true);
  });

  it("refuses duplicate mints or unknown source", () => {
    const dup = parseWire(MarketSnapshotSchema, {
      tokens: [tokenMarket(), tokenMarket()],
      fetchedAt: 1_765_400_010_000,
      source: "coingecko",
    });
    expect(dup.ok).toBe(false);

    const badSource = parseWire(MarketSnapshotSchema, {
      tokens: [tokenMarket()],
      fetchedAt: 1_765_400_010_000,
      source: "geckoterminal",
    });
    expect(badSource.ok).toBe(false);
  });
});

describe("WalletBalancesSchema and BalancesQuerySchema", () => {
  it("round-trips lamports and raw token balances as decimal strings", () => {
    const balances = {
      owner: wallet(OWNER),
      lamports: lamports(2_500_000_000n),
      tokens: { [USDC]: raw(12_345_678n) },
      fetchedAt: unixMs(1_765_400_010_000),
    };
    const encoded = encode(WalletBalancesSchema, balances);
    expect(encoded).toContain('"lamports":"2500000000"');
    expect(encoded).toContain(`"${USDC}":"12345678"`);
    expect(decode(WalletBalancesSchema, encoded)).toEqual({ ok: true, value: balances });
  });

  it("rejects numeric lamports, non-address token keys, and invalid owner queries", () => {
    expect(
      parseWire(WalletBalancesSchema, {
        owner: OWNER,
        lamports: 1000,
        tokens: {},
        fetchedAt: 1_765_400_010_000,
      }).ok,
    ).toBe(false);
    expect(
      parseWire(WalletBalancesSchema, {
        owner: OWNER,
        lamports: "1000",
        tokens: { "not-a-mint": "1" },
        fetchedAt: 1_765_400_010_000,
      }).ok,
    ).toBe(false);
    expect(parseWire(BalancesQuerySchema, { owner: OWNER }).ok).toBe(true);
    expect(parseWire(BalancesQuerySchema, { owner: "bad" }).ok).toBe(false);
    expect(parseWire(BalancesQuerySchema, { owner: OWNER, extra: "1" }).ok).toBe(false);
  });
});
