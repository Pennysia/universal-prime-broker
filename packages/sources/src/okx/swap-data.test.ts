import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseOkxSwapInstruction } from "./parse";
import { decodeOkxSwapArgsEnd } from "./swap-args";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function buildWithSwapData(data: Buffer): Record<string, unknown> {
  const f = structuredClone(
    loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as Record<string, unknown>,
  );
  const ixs = (f["data"] as Record<string, unknown>)["instructionLists"] as Record<
    string,
    unknown
  >[];
  (ixs[2] as Record<string, unknown>)["data"] = data.toString("base64");
  return f;
}

function swapBuf(discHex: string, routes: Buffer[], tailHex = ""): Buffer {
  const header = Buffer.alloc(38);
  Buffer.from(discHex, "hex").copy(header, 0);
  header.writeBigUInt64LE(42n, 8);
  header.writeBigUInt64LE(REQ.amount, 16);
  header.writeBigUInt64LE(14_250_000n, 24);
  header.writeUInt16LE(REQ.slippageBps, 32);
  header.writeUInt32LE(routes.length, 34);
  return Buffer.concat([header, ...routes, Buffer.from(tailHex, "hex")]);
}

function routeEntry(dexHex: string, weight = 10_000, index = 1): Buffer {
  const dex = Buffer.from(dexHex, "hex");
  const end = Buffer.alloc(3);
  end.writeUInt16LE(weight, 0);
  end.writeUInt8(index, 2);
  return Buffer.concat([dex, end]);
}

const UNIT_ROUTE = routeEntry("01");

describe("decodeOkxSwapArgsEnd", () => {
  it("decodes unit, fixed-payload, and variable-payload Dex variants to exact offsets", () => {
    // 1. PumpfunBuy (tag 23 = 0x17, is_cash_back = false -> 0x00)
    const pumpfun = routeEntry("1700");
    // 2. HumidifiSwap2 (tag 81 = 0x51, swap_id: u64)
    const humidifi = routeEntry(`51${"0102030405060708"}`);
    // 3. SolRfqV2 (tag 117 = 0x75, side=1, rfq_id u64, expire_at i64, 1 level = 16 bytes)
    const solRfqV2 = routeEntry(`7501${"00".repeat(16)}01000000${"11".repeat(16)}`);
    // 4. MeteoraDlmmSwap2Hook (tag 119 = 0x77, 2 slices [type=0 len=2, type=1 len=3], bin_array_count=4)
    const meteoraHook = routeEntry("77020000000002010304");
    // 5. DynamicRouteV1 (tag 126 = 0x7e, 2 candidates [Manifest=0, HumidifiSwap2=3 + 8B], mode=Hint(2) + u8(1))
    const dynamicRoute = routeEntry(`7e020000000003${"aa".repeat(8)}0201`);
    // 6. Native (tag 133 = 0x85, 3-byte quote_data)
    const native = routeEntry("8503000000deadbf");

    const buf = swapBuf(
      "f8c69e91e17587c8",
      [pumpfun, humidifi, solRfqV2, meteoraHook, dynamicRoute, native],
      "aabbcc",
    );
    expect(decodeOkxSwapArgsEnd(buf)).toBe(buf.length - 3);
  });

  it("fails closed on unknown Dex tag, invalid bool, invalid enum tag, or truncated payload", () => {
    expect(decodeOkxSwapArgsEnd(swapBuf("f8c69e91e17587c8", [routeEntry("99")]))).toBeNull(); // tag 153
    expect(decodeOkxSwapArgsEnd(swapBuf("f8c69e91e17587c8", [routeEntry("1702")]))).toBeNull(); // PumpfunBuy bool=2
    expect(decodeOkxSwapArgsEnd(swapBuf("f8c69e91e17587c8", [routeEntry("7502")]))).toBeNull(); // SolRfqV2 side=2
    expect(
      decodeOkxSwapArgsEnd(swapBuf("f8c69e91e17587c8", [routeEntry("7e010000001a00")])),
    ).toBeNull(); // DynamicCandidate tag 26
    expect(
      decodeOkxSwapArgsEnd(swapBuf("f8c69e91e17587c8", [routeEntry("8505000000aa")])),
    ).toBeNull(); // Native truncated
  });
});

describe("checkOkxSwapInstruction fee and trailing-byte invariants", () => {
  it("refuses swap_tob_v3 zero-trailing-bytes canonical Borsh commission bypasses", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    // MultiCommissionConfig { flags: 3, rates: [300, 0] } + trim_config: None (00)
    // Last 6 bytes are all 0x00 (MSB of 300, u32 0, None tag 0).
    const bypass300 = swapBuf("0ebf2cf68ee1e09d", [UNIT_ROUTE], "03020000002c0100000000000000");
    expect(parseOkxSwapInstruction(buildWithSwapData(bypass300), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    // MultiCommissionConfig { flags: 1, rates: [500, 0] } + trim_config: None (00)
    const bypass500 = swapBuf("0ebf2cf68ee1e09d", [UNIT_ROUTE], "0102000000f40100000000000000");
    expect(parseOkxSwapInstruction(buildWithSwapData(bypass500), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    // Non-empty rates even when flags = 0
    const nonEmptyRates = swapBuf("0ebf2cf68ee1e09d", [UNIT_ROUTE], "00010000000000000000");
    expect(parseOkxSwapInstruction(buildWithSwapData(nonEmptyRates), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });
  });

  it("accepts fee-free swap_tob_v3 with TrimConfig{charge_rate=0} and refuses charge_rate>0", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    // flags=0, rates=[], trim=Some{trim_rate=10, charge_rate=0} -> ends with 0x00!
    const v3SomeZeroCharge = swapBuf("0ebf2cf68ee1e09d", [UNIT_ROUTE], "0000000000010a000000");
    expect(parseOkxSwapInstruction(buildWithSwapData(v3SomeZeroCharge), REQ, accounts).ok).toBe(
      true,
    );

    // flags=0, rates=[], trim=Some{trim_rate=10, charge_rate=1}
    const v3SomeNonZeroCharge = swapBuf("0ebf2cf68ee1e09d", [UNIT_ROUTE], "0000000000010a000100");
    expect(parseOkxSwapInstruction(buildWithSwapData(v3SomeNonZeroCharge), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    // Invalid Option discriminant (2)
    const v3BadOpt = swapBuf("0ebf2cf68ee1e09d", [UNIT_ROUTE], "000000000002");
    expect(parseOkxSwapInstruction(buildWithSwapData(v3BadOpt), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_instruction",
    });
  });

  it("refuses trailing-zero padding bypasses on swap, swap_tob, swap_tob_enhanced, and swap_tob_v3", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    // swap_tob_enhanced with charge_rate = 500 (0xf401) + 9 appended zero bytes
    const enhPaddedFee = swapBuf(
      "be9ca9b0959aa16c",
      [UNIT_ROUTE],
      `00000000000000f401${"00".repeat(9)}`,
    );
    expect(parseOkxSwapInstruction(buildWithSwapData(enhPaddedFee), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    // swap_tob_enhanced with zero fees + 1 trailing zero byte
    const enhPaddedZero = swapBuf("be9ca9b0959aa16c", [UNIT_ROUTE], `${"00".repeat(9)}00`);
    expect(parseOkxSwapInstruction(buildWithSwapData(enhPaddedZero), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_instruction",
    });

    // swap_tob with commission_info = 500 + 7 appended zero bytes
    const tobPaddedFee = swapBuf(
      "aa2955b184501f35",
      [UNIT_ROUTE],
      `f4010000000000${"00".repeat(7)}`,
    );
    expect(parseOkxSwapInstruction(buildWithSwapData(tobPaddedFee), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    // swap_tob_v3 fee-free + trailing zero byte
    const v3Padded = swapBuf("0ebf2cf68ee1e09d", [UNIT_ROUTE], "00000000000000");
    expect(parseOkxSwapInstruction(buildWithSwapData(v3Padded), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_instruction",
    });

    // direct swap + trailing zero byte
    const swapPadded = swapBuf("f8c69e91e17587c8", [UNIT_ROUTE], "00");
    expect(parseOkxSwapInstruction(buildWithSwapData(swapPadded), REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_instruction",
    });

    // direct swap with exact length passes
    const swapExact = swapBuf("f8c69e91e17587c8", [UNIT_ROUTE]);
    expect(parseOkxSwapInstruction(buildWithSwapData(swapExact), REQ, accounts).ok).toBe(true);
  });
});
