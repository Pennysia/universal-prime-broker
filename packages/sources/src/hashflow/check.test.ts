import { floorAfterSlippage } from "@upb/core/bps";
import { mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { checkBuildFloor, checkFirmRfq, priceFromLevels } from "./check";
import { type MakerPriceLevels, parsePriceLevels, parseRfqResponse } from "./parse";
import { MIN_FIRM_VALIDITY_MS } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const TAKER = wallet("GKTjXZ6FdiWBdQdqBrwNNxq7GbskqzMRoGikXtSXBNjd");
const OTHER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

const request = (amount: bigint, slippageBps = 50): QuoteRequest => ({
  sell: SOL,
  buy: USDC,
  amount: raw(amount),
  slippageBps,
  taker: TAKER,
});

const levelsFixture = loadFixture(FIXTURES, "price-levels.docs.json");
const rfqFixture = loadFixture(FIXTURES, "rfq-sol-usdc.docs.json");

function parsedRfq() {
  const res = parseRfqResponse(rfqFixture);
  if (!res.ok) throw new Error(res.reason);
  return res.value;
}

describe("priceFromLevels", () => {
  it("computes multi-level incremental fills in exact bigint and picks the best maker", () => {
    const levels = parsePriceLevels(levelsFixture, SOL, USDC);
    if (!levels.ok) throw new Error(levels.reason);
    // Selling 3 SOL:
    // mm-alpha: 0.5*150 + 1.5*150 + 1.0*149.5 = 449.5 USDC
    // mm-beta:  0*150.25 + 2.0*150.25 + 1.0*149.8 = 450.3 USDC (wins)
    const res = priceFromLevels(levels.value, request(3_000_000_000n, 50));
    if (!res.ok) throw new Error(res.reason);
    expect(res.value.maker).toBe("mm-beta");
    expect(res.value.out).toBe(450_300_000n);
    expect(res.value.providerMin).toBe(floorAfterSlippage(raw(450_300_000n), 50));
    expect(res.value.route).toEqual([
      { venue: "mm-beta", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
  });

  it("enforces first-level minimum and allows small amounts when first level q is 0", () => {
    const onlyMin: MakerPriceLevels[] = [
      {
        maker: "mm-alpha",
        levels: [
          { q: "0.5", p: "150" },
          { q: "1.5", p: "150" },
        ],
      },
    ];
    expect(priceFromLevels(onlyMin, request(400_000_000n))).toEqual({
      ok: false,
      status: "no_route",
      reason: "no_levels",
    });
    expect(priceFromLevels(onlyMin, request(500_000_000n))).toMatchObject({
      ok: true,
      value: { out: 75_000_000n },
    });

    const zeroMin: MakerPriceLevels[] = [
      {
        maker: "mm-beta",
        levels: [
          { q: "0", p: "150.25" },
          { q: "2", p: "150.25" },
        ],
      },
    ];
    // 0.001 SOL -> 0.15025 USDC = 150_250 raw
    expect(priceFromLevels(zeroMin, request(1_000_000n))).toMatchObject({
      ok: true,
      value: { out: 150_250n },
    });

    // Sub-unit fractional digits on level 0 round the minimum UP (USDC has 6 decimals)
    const fractionalMin: MakerPriceLevels[] = [
      {
        maker: "mm-usdc",
        levels: [
          { q: "1.0000005", p: "1" },
          { q: "5", p: "1" },
        ],
      },
    ];
    const usdcReq = (amount: bigint): QuoteRequest => ({
      sell: USDC,
      buy: USDT,
      amount: raw(amount),
      slippageBps: 50,
      taker: TAKER,
    });
    expect(priceFromLevels(fractionalMin, usdcReq(1_000_000n))).toEqual({
      ok: false,
      status: "no_route",
      reason: "no_levels",
    });
    expect(priceFromLevels(fractionalMin, usdcReq(1_000_001n))).toMatchObject({
      ok: true,
      value: { out: 1_000_001n },
    });

    // Trailing zeros beyond sellDecimals do not bump the minimum
    const exactMin: MakerPriceLevels[] = [
      { maker: "mm-usdc", levels: [{ q: "1.0000000", p: "1" }] },
    ];
    expect(priceFromLevels(exactMin, usdcReq(1_000_000n))).toMatchObject({
      ok: true,
      value: { out: 1_000_000n },
    });
  });

  it("returns no_route when depth is insufficient or rounded output is zero", () => {
    const levels = parsePriceLevels(levelsFixture, SOL, USDC);
    if (!levels.ok) throw new Error(levels.reason);
    // Max depth across both makers is 7 SOL
    expect(priceFromLevels(levels.value, request(8_000_000_000n))).toEqual({
      ok: false,
      status: "no_route",
      reason: "no_levels",
    });
    // 1 lamport at 150.25 USDC/SOL floors to 0 raw USDC
    expect(priceFromLevels(levels.value, request(1n))).toEqual({
      ok: false,
      status: "no_route",
      reason: "no_levels",
    });
  });

  it("rounds indicative output down (floor) even when the fractional remainder is >= 0.5", () => {
    const maker: MakerPriceLevels[] = [
      {
        maker: "mm-beta",
        levels: [
          { q: "0", p: "150.25" },
          { q: "2", p: "150.25" },
        ],
      },
    ];
    // 1_000_005 lamports * 150.25 USDC/SOL = 150_250.75125 raw USDC -> floors to 150_250
    expect(priceFromLevels(maker, request(1_000_005n))).toMatchObject({
      ok: true,
      value: { out: 150_250n },
    });
  });

  it("refuses malformed decimal strings (exponents, negatives, zero price) and unreviewed mints", () => {
    const expQ: MakerPriceLevels[] = [{ maker: "m", levels: [{ q: "1e2", p: "150" }] }];
    expect(priceFromLevels(expQ, request(1_000_000_000n))).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "level_quantity",
    });

    const zeroP: MakerPriceLevels[] = [{ maker: "m", levels: [{ q: "10", p: "0" }] }];
    expect(priceFromLevels(zeroP, request(1_000_000_000n))).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "level_price",
    });

    const unreviewed = mint("11111111111111111111111111111112");
    expect(priceFromLevels([], { ...request(1_000_000_000n), sell: unreviewed })).toMatchObject({
      ok: false,
      status: "unavailable",
      reason: "unreviewed_mint",
    });
  });
});

describe("checkFirmRfq", () => {
  const now = unixMs(1_796_956_800_000); // 60 s before fixture expiry (1796956860)

  it("accepts an exact matching firm quote and sets providerMin = out", () => {
    const res = checkFirmRfq(parsedRfq(), request(1_000_000_000n), TAKER, now);
    if (!res.ok) throw new Error(res.reason);
    expect(res.value.out).toBe(150_250_000n);
    expect(res.value.providerMin).toBe(150_250_000n);
    expect(res.value.expiresAt).toBe(1_796_956_860_000);
    expect(res.value.route).toEqual([
      { venue: "Hashflow RFQ", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
  });

  it("pro-rates output downward when the maker signed a larger baseTokenAmount", () => {
    // Signed 1 SOL -> 150.25 USDC; we ask for 0.333333333 SOL
    // floor(150_250_000 * 333_333_333 / 1_000_000_000) = 50_083_333
    const res = checkFirmRfq(parsedRfq(), request(333_333_333n), TAKER, now);
    if (!res.ok) throw new Error(res.reason);
    expect(res.value.out).toBe(50_083_333n);
    expect(res.value.providerMin).toBe(50_083_333n);
  });

  it("refuses mint mismatch, baseTokenAmount below asked, wrong trader, expired, or < 15s left", () => {
    const q = parsedRfq();
    expect(checkFirmRfq(q, { ...request(1_000_000_000n), buy: USDT }, TAKER, now)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });

    expect(checkFirmRfq(q, request(1_000_000_001n), TAKER, now)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });

    expect(checkFirmRfq(q, request(1_000_000_000n), OTHER, now)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "trader_mismatch",
    });

    const atExpiry = unixMs(1_796_956_860_000);
    expect(checkFirmRfq(q, request(1_000_000_000n), TAKER, atExpiry)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "quote_expired",
    });

    const tooClose = unixMs(1_796_956_860_000 - MIN_FIRM_VALIDITY_MS + 1);
    expect(checkFirmRfq(q, request(1_000_000_000n), TAKER, tooClose, MIN_FIRM_VALIDITY_MS)).toEqual(
      { ok: false, status: "no_route", reason: "expiring_soon" },
    );

    const exactMin = unixMs(1_796_956_860_000 - MIN_FIRM_VALIDITY_MS);
    expect(checkFirmRfq(q, request(1_000_000_000n), TAKER, exactMin, MIN_FIRM_VALIDITY_MS).ok).toBe(
      true,
    );
  });

  it("maps a zero output to no_route", () => {
    const zeroOut = { ...parsedRfq(), quoteTokenAmount: raw(0n) };
    expect(checkFirmRfq(zeroOut, request(1_000_000_000n), TAKER, now)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });
  });
});

describe("checkBuildFloor", () => {
  it("accepts a firm output at or above floorAfterSlippage(shownOut, slippageBps) and refuses worse", () => {
    // shown = 100_000_000, slippage = 50 bps -> floor = 99_500_000
    expect(checkBuildFloor(raw(99_500_000n), raw(100_000_000n), 50)).toEqual({
      ok: true,
      value: raw(99_500_000n),
    });
    expect(checkBuildFloor(raw(99_499_999n), raw(100_000_000n), 50)).toEqual({
      ok: false,
      status: "no_route",
      reason: "worse_than_shown",
    });
  });
});
