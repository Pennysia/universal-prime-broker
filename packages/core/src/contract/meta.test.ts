import { describe, expect, it } from "vitest";
import { parseWire } from "./codec";
import { MetaViewSchema } from "./meta";
import { TokenInfoSchema, TokenListSchema } from "./tokens";

// Constructed payloads (hand-made, not captured).
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = "So11111111111111111111111111111111111111112";
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";

const resolved = {
  plan: "keyless",
  state: "resolved",
  precision: "minute",
  label: "Keyless · minute candles",
  resolvedAt: 1_765_400_000_000,
};
const unresolved = {
  plan: null,
  state: "unresolved",
  precision: null,
  label: null,
  resolvedAt: null,
};

function meta(overrides: Record<string, unknown> = {}) {
  return {
    plan: resolved,
    capabilities: { orders: true, sender: true, secondCandles: false },
    providers: [
      { id: "jupiter", enabled: true, needsKey: false },
      { id: "zerox", enabled: false, needsKey: true },
    ],
    attribution: [
      { text: "Price data by CoinGecko", href: "https://www.coingecko.com", where: "trade" },
    ],
    rent: { "spl-token": "2039280", "token-2022": null },
    assumptions: { bandFloorCentiBps: { candles: "1000", priorTrade: "5000" }, indexLagMs: 120000 },
    ...overrides,
  };
}

function token(overrides: Record<string, unknown> = {}) {
  return {
    mint: USDC,
    symbol: "USDC",
    name: "USD Coin",
    decimals: 6,
    program: "spl-token",
    coingeckoId: "usd-coin",
    logoUrl: "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png",
    referencePool: POOL,
    ...overrides,
  };
}

describe("MetaViewSchema", () => {
  it.each<[string, Record<string, unknown>, boolean]>([
    ["resolved plan", {}, true],
    ["unresolved plan", { plan: unresolved }, true],
    ["error plan", { plan: { ...unresolved, state: "error" } }, true],
    ["resolved without an id", { plan: { ...resolved, plan: null } }, false],
    ["unresolved with an id", { plan: { ...unresolved, plan: "demo" } }, false],
    [
      "resolved with neither id nor precision",
      { plan: { ...resolved, plan: null, precision: null } },
      false,
    ],
    [
      "unresolved with an id and a precision",
      { plan: { ...unresolved, plan: "demo", precision: "minute" } },
      false,
    ],
    ["unknown plan", { plan: { ...resolved, plan: "enterprise" } }, false],
    ["unknown provider", { providers: [{ id: "acme", enabled: true, needsKey: false }] }, false],
    [
      "http attribution link",
      { attribution: [{ text: "x", href: "http://www.coingecko.com", where: "trade" }] },
      false,
    ],
    [
      "unknown attribution place",
      { attribution: [{ text: "x", href: "https://www.coingecko.com", where: "modal" }] },
      false,
    ],
    ["rent as a number", { rent: { "spl-token": 2039280, "token-2022": null } }, false],
    ["missing rent program", { rent: { "spl-token": null } }, false],
    ["no orders capability", { capabilities: { sender: true, secondCandles: false } }, false],
    ["no assumptions", { assumptions: undefined }, false],
    [
      "a zero band floor",
      { assumptions: { bandFloorCentiBps: { candles: "0", priorTrade: "5000" }, indexLagMs: 1 } },
      false,
    ],
    [
      "a band floor as a number",
      { assumptions: { bandFloorCentiBps: { candles: 1000, priorTrade: "5000" }, indexLagMs: 1 } },
      false,
    ],
    [
      "a zero index lag",
      { assumptions: { bandFloorCentiBps: { candles: "1", priorTrade: "1" }, indexLagMs: 0 } },
      false,
    ],
  ])("%s", (_name, overrides, valid) => {
    expect(parseWire(MetaViewSchema, meta(overrides)).ok).toBe(valid);
  });

  it("reads rent as lamports and keeps unknown rent null", () => {
    const parsed = parseWire(MetaViewSchema, meta());
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(parsed.value.rent).toEqual({ "spl-token": 2_039_280n, "token-2022": null });
  });

  it("reads the orders capability and the assumptions", () => {
    const parsed = parseWire(MetaViewSchema, meta());
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(parsed.value.capabilities.orders).toBe(true);
    expect(parsed.value.assumptions).toEqual({
      bandFloorCentiBps: { candles: 1000n, priorTrade: 5000n },
      indexLagMs: 120_000,
    });
  });
});

describe("TokenInfoSchema and TokenListSchema", () => {
  it.each<[string, Record<string, unknown>, boolean]>([
    ["reviewed token", {}, true],
    [
      "no CoinGecko id, logo or pool",
      { coingeckoId: null, logoUrl: null, referencePool: null },
      true,
    ],
    ["token-2022", { program: "token-2022" }, true],
    ["decimals 19", { decimals: 19 }, false],
    ["unknown program", { program: "token-2024" }, false],
    ["empty symbol", { symbol: "" }, false],
    ["bad mint", { mint: "USDC" }, false],
    ["bad CoinGecko id", { coingeckoId: "USD Coin" }, false],
    ["http logo", { logoUrl: "http://coin-images.coingecko.com/x.png" }, false],
    ["bad pool", { referencePool: "pool" }, false],
  ])("%s", (_name, overrides, valid) => {
    expect(parseWire(TokenInfoSchema, token(overrides)).ok).toBe(valid);
  });

  it("refuses a list with a mint twice", () => {
    const sol = token({ mint: SOL, symbol: "SOL", name: "Solana", decimals: 9 });
    expect(parseWire(TokenListSchema, { tokens: [token(), sol] }).ok).toBe(true);
    expect(parseWire(TokenListSchema, { tokens: [token(), token()] }).ok).toBe(false);
  });
});
