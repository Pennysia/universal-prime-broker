import { createHash } from "node:crypto";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { checkBgwInstructionFees } from "./bgw-fees";
import { bpsToPercentNumber, parseBitgetJson, parseBitgetQuote, parseBitgetSwap } from "./parse";
import { BITGET_AGGREGATOR_PROGRAM, BITGET_SWAP_PROGRAM } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = "11111111111111111111111111111112";

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

async function accounts() {
  const acc = await takerAccounts(TAKER, WSOL, USDC);
  if (acc === null) throw new Error("expected reviewed taker accounts");
  return acc;
}

describe("bitget parser", () => {
  it("converts slippage bps to exact percent numbers and rejects out-of-range values", () => {
    expect(bpsToPercentNumber(0)).toBe(0);
    expect(bpsToPercentNumber(50)).toBe(0.5);
    expect(bpsToPercentNumber(100)).toBe(1);
    expect(bpsToPercentNumber(125)).toBe(1.25);
    expect(bpsToPercentNumber(1_000)).toBe(10);
    expect(bpsToPercentNumber(-1)).toBeNull();
    expect(bpsToPercentNumber(1_001)).toBeNull();
    expect(bpsToPercentNumber(1_500)).toBeNull();
    expect(bpsToPercentNumber(10_000)).toBeNull();
    expect(bpsToPercentNumber(0.5)).toBeNull();
  });

  it("parses the documented-schema /quote fixture with exact bigint output", () => {
    const json = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const parsed = parseBitgetQuote(json, REQ);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(18_450_000n);
    expect(parsed.quote.providerMin).toBe(18_357_750n);
    expect(parsed.quote.market).toBe("bgwaggregator");
    expect(parsed.quote.route).toEqual([
      { venue: "bgwaggregator", inMint: WSOL, outMint: USDC, shareBps: 10_000 },
    ]);
  });

  it("reads u64 amounts above 2^53 as exact bigints from JSON source text without Number loss", () => {
    const huge = "18446744073709551615"; // u64 max
    const text = `{"status":0,"data":{"toAmount":"${huge}","amountUnit":"wei","market":"bgwaggregator","timestamp":9007199254740993}}`;
    const json = parseBitgetJson(text) as { data: { timestamp: unknown } };
    expect(json.data.timestamp).toBe(9007199254740993n);
    const parsed = parseBitgetQuote(json, REQ);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(18446744073709551615n);
  });

  it("refuses numeric toAmount (amounts must be canonical decimal strings, never Number)", () => {
    const json = clone(loadFixture(FIXTURES, "quote-sol-usdc.constructed.json")) as {
      data: Record<string, unknown>;
    };
    json.data["toAmount"] = 18_450_000;
    const parsed = parseBitgetQuote(json, REQ);
    expect(parsed).toEqual({ ok: false, status: "invalid_response", reason: "amounts" });
  });

  it("refuses /quote when amountUnit is missing or not wei", () => {
    for (const unit of [undefined, "token", "WEI"]) {
      const json = clone(loadFixture(FIXTURES, "quote-sol-usdc.constructed.json")) as {
        data: Record<string, unknown>;
      };
      json.data["amountUnit"] = unit;
      const parsed = parseBitgetQuote(json, REQ);
      expect(parsed).toEqual({ ok: false, status: "invalid_response", reason: "amount_unit" });
    }
  });

  it("returns no_route on zero output in /quote", () => {
    const json = clone(loadFixture(FIXTURES, "quote-sol-usdc.constructed.json")) as {
      data: Record<string, unknown>;
    };
    json.data["toAmount"] = "0";
    expect(parseBitgetQuote(json, REQ)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });
  });

  it("parses the bgwaggregator /swap fixture, discarding budget and ATA instructions", async () => {
    const acc = await accounts();
    const json = loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json");
    const parsed = parseBitgetSwap(json, REQ, acc, "bgwaggregator");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.build.out).toBe(18_450_000n);
    expect(parsed.build.providerMin).toBe(18_357_750n);
    expect(parsed.build.swap.programAddress).toBe(BITGET_AGGREGATOR_PROGRAM);
    expect(parsed.build.spec.name).toBe("swap_spl_spl_v3");
    expect(parsed.build.lookupTables).toHaveLength(2);
    expect(parsed.build.cuHint).toBe(320_000);
  });

  it("parses the jupiter-router /swap fixture (shared_accounts_route_v2) and swap_spl_white_v4 fixture", async () => {
    const acc = await accounts();
    const jup = loadFixture(FIXTURES, "swap-jup-sol-usdc.constructed.json");
    const parsedJup = parseBitgetSwap(jup, REQ, acc, "jupiter");
    expect(parsedJup.ok).toBe(true);
    if (!parsedJup.ok) return;
    expect(parsedJup.build.swap.programAddress).toBe(BITGET_SWAP_PROGRAM);
    expect(parsedJup.build.spec.name).toBe("shared_accounts_route_v2");
    expect(parsedJup.build.lookupTables).toHaveLength(3);

    const v4 = loadFixture(FIXTURES, "swap-bgw-v4-sol-usdc.constructed.json");
    const parsedV4 = parseBitgetSwap(v4, REQ, acc, "bgwaggregator");
    expect(parsedV4.ok).toBe(true);
    if (!parsedV4.ok) return;
    expect(parsedV4.build.swap.programAddress).toBe(BITGET_AGGREGATOR_PROGRAM);
    expect(parsedV4.build.spec.name).toBe("swap_spl_white_v4");
  });

  it("refuses v1 transactions", async () => {
    const acc = await accounts();
    const json = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: Record<string, unknown>;
    };
    json.data["version"] = "v1";
    expect(parseBitgetSwap(json, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transaction_version",
    });
  });

  it("refuses missing, non-positive, non-integer, or unsafe deadline in /swap", async () => {
    const acc = await accounts();
    for (const badDeadline of [undefined, null, 0, -1, 1.5, "120", "bad", 9_007_199_254_740_993n]) {
      const json = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
        data: Record<string, unknown>;
      };
      json.data["deadline"] = badDeadline;
      expect(parseBitgetSwap(json, REQ, acc, "bgwaggregator")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "deadline",
      });
    }
  });

  it("refuses multiple router swap instructions or mixed routers", async () => {
    const acc = await accounts();
    const bgw = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: { instructionLists: unknown[] };
    };
    const jup = loadFixture(FIXTURES, "swap-jup-sol-usdc.constructed.json") as {
      data: { instructionLists: unknown[] };
    };
    bgw.data.instructionLists.push(jup.data.instructionLists[1]);
    expect(parseBitgetSwap(bgw, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "multiple_swaps",
    });
  });

  it("refuses unknown programs and disallowed discriminators", async () => {
    const acc = await accounts();
    const badProg = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ programId: string; accounts: unknown[]; data: string }> };
    };
    badProg.data.instructionLists.push({
      programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
      accounts: [],
      data: "AQ==",
    });
    expect(parseBitgetSwap(badProg, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unexpected_program",
    });

    const badDisc = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ programId: string; data: string }> };
    };
    const swapIx = badDisc.data.instructionLists[3];
    if (!swapIx) throw new Error("missing swap ix");
    const bytes = Buffer.from(swapIx.data, "base64");
    createHash("sha256").update("global:swap_sol_spl_v3").digest().subarray(0, 8).copy(bytes, 0);
    swapIx.data = bytes.toString("base64");
    expect(parseBitgetSwap(badDisc, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "disallowed_discriminator",
    });

    const badJupDisc = clone(loadFixture(FIXTURES, "swap-jup-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ data: string }> };
    };
    const jupIx = badJupDisc.data.instructionLists[1];
    if (!jupIx) throw new Error("missing jup ix");
    const jupBytes = Buffer.from(jupIx.data, "base64");
    createHash("sha256").update("global:route_v2").digest().subarray(0, 8).copy(jupBytes, 0);
    jupIx.data = jupBytes.toString("base64");
    expect(parseBitgetSwap(badJupDisc, REQ, acc, "jupiter")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "disallowed_discriminator",
    });
  });

  it("refuses any extra signer on swap or helper instructions", async () => {
    const acc = await accounts();
    const json = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: {
        instructionLists: Array<{
          accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
        }>;
      };
    };
    json.data.instructionLists[0]?.accounts.push({
      pubkey: OTHER,
      isSigner: true,
      isWritable: false,
    });
    expect(parseBitgetSwap(json, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "extra_signer",
    });
  });

  it("accepts non-signer destination_owner/payer on bgwaggregator when taker matches, but refuses non-taker or unsigned source_owner", async () => {
    const acc = await accounts();
    // Fixture already has accounts[3] (destination_owner) with isSigner: false; also allow accounts[1] (payer) non-signer
    const okPayer = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: {
        instructionLists: Array<{
          accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
        }>;
      };
    };
    const swapAccts = okPayer.data.instructionLists[3]?.accounts;
    if (!swapAccts?.[1] || !swapAccts[3]) throw new Error("missing swap accounts");
    expect(swapAccts[3].isSigner).toBe(false);
    swapAccts[1].isSigner = false;
    expect(parseBitgetSwap(okPayer, REQ, acc, "bgwaggregator").ok).toBe(true);

    // Unsigned source_owner ([2]) is refused
    const noSourceSigner = clone(okPayer);
    const accts2 = noSourceSigner.data.instructionLists[3]?.accounts;
    if (!accts2?.[2]) throw new Error("missing source_owner");
    accts2[2].isSigner = false;
    expect(parseBitgetSwap(noSourceSigner, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_signer",
    });

    // Non-taker at [1], [2], or [3] is refused
    for (const idx of [1, 2, 3] as const) {
      const badTaker = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
        data: {
          instructionLists: Array<{
            accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
          }>;
        };
      };
      const acct = badTaker.data.instructionLists[3]?.accounts[idx];
      if (!acct) throw new Error("missing account");
      acct.pubkey = OTHER;
      acct.isSigner = false;
      expect(parseBitgetSwap(badTaker, REQ, acc, "bgwaggregator")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "swap_signer",
      });
    }
  });

  it("refuses platform fees, fee recipients, and non-zero instruction fee bytes", async () => {
    const acc = await accounts();

    // 1. Response-level feeRate / feeRecipient / swapFee / platformFee / appFee / items
    for (const [patch, expectedReason] of [
      [{ feeRate: 0.003 }, "platform_fee"],
      [{ feeRecipientEnabled: true }, "fee_recipient"],
      [{ feeRecipientEnabled: "true" }, "fee_recipient"],
      [{ feeRecipientEnabled: 1 }, "fee_recipient"],
      [{ feeRecipientAddress: OTHER }, "fee_recipient"],
      [{ swapFee: { feeRate: "0.005", feeDueAmount: "100" } }, "platform_fee"],
      [{ platformFee: { amount: "500" } }, "platform_fee"],
      [{ appFee: { rate: "0.005" } }, "platform_fee"],
      [
        { fee: { totalAmountInUsd: "0.00", appFee: { amount: "500", rate: "0.005" } } },
        "platform_fee",
      ],
      [
        { fee: { totalAmountInUsd: "0", platformFee: { amount: "500", amountInUsd: "0" } } },
        "platform_fee",
      ],
      [{ fee: { platformFee: { items: [{ token: USDC, amount: "500" }] } } }, "platform_fee"],
      [{ fee: { platformFee: { items: [{ token: USDC }] } } }, "platform_fee"],
    ] as const) {
      const json = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
        data: Record<string, unknown>;
      };
      Object.assign(json.data, patch);
      expect(parseBitgetSwap(json, REQ, acc, "bgwaggregator")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: expectedReason,
      });

      const quoteJson = clone(loadFixture(FIXTURES, "quote-sol-usdc.constructed.json")) as {
        data: Record<string, unknown>;
      };
      Object.assign(quoteJson.data, patch);
      expect(parseBitgetQuote(quoteJson, REQ)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: expectedReason,
      });
    }

    // Zero fee buckets and explicit false feeRecipientEnabled are accepted
    const zeroFeeQuote = clone(loadFixture(FIXTURES, "quote-sol-usdc.constructed.json")) as {
      data: Record<string, unknown>;
    };
    Object.assign(zeroFeeQuote.data, {
      feeRecipientEnabled: false,
      fee: {
        totalAmountInUsd: "0.00",
        platformFee: { amountInUsd: "0", items: [{ token: USDC, amount: "0" }] },
        appFee: { amount: "0", rate: "0", items: [] },
      },
    });
    expect(parseBitgetQuote(zeroFeeQuote, REQ).ok).toBe(true);

    // 2. Non-zero platform_fee_bps or positive_slippage_bps in shared_accounts_route_v2
    for (const [offset, bps] of [
      [27, 50],
      [29, 25],
    ] as const) {
      const jup = clone(loadFixture(FIXTURES, "swap-jup-sol-usdc.constructed.json")) as {
        data: { instructionLists: Array<{ data: string }> };
      };
      const swapIx = jup.data.instructionLists[1];
      if (!swapIx) throw new Error("missing swap ix");
      const bytes = Buffer.from(swapIx.data, "base64");
      bytes.writeUInt16LE(bps, offset);
      swapIx.data = bytes.toString("base64");
      expect(parseBitgetSwap(jup, REQ, acc, "jupiter")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "platform_fee",
      });
    }

    // 2b. swap_spl_white_v4: non-None optional whitelist account [4] and trailing 50 bps fee
    const v4Acct = clone(loadFixture(FIXTURES, "swap-bgw-v4-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ accounts: Array<{ pubkey: string }>; data: string }> };
    };
    const v4Opt = v4Acct.data.instructionLists[1]?.accounts[4];
    if (!v4Opt) throw new Error("missing v4 optional account");
    v4Opt.pubkey = OTHER;
    expect(parseBitgetSwap(v4Acct, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "fee_recipient",
    });

    const v4Fee = clone(loadFixture(FIXTURES, "swap-bgw-v4-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ data: string }> };
    };
    const v4Ix = v4Fee.data.instructionLists[1];
    if (!v4Ix) throw new Error("missing v4 ix");
    const v4Bytes = Buffer.from(v4Ix.data, "base64");
    v4Bytes.writeUInt16LE(101, 53); // > 100 bps (1.00% cap) at +9 inside 25-byte fee block
    v4Ix.data = v4Bytes.toString("base64");
    expect(parseBitgetSwap(v4Fee, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    // 3. Trailing commission_bps (50 bps) or fixed_fee after route-plan steps in swap_spl_spl_v3,
    // even when data[8] === 0 (matches mainnet tx 4N4S8yd... and 3VWTas6...)
    for (const [offset, write] of [
      [43, (b: Buffer) => b.writeUInt16LE(50, 43)],
      [45, (b: Buffer) => b.writeBigUInt64LE(125_663n, 45)],
    ] as const) {
      const bgw = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
        data: { instructionLists: Array<{ data: string }> };
      };
      const bgwIx = bgw.data.instructionLists[3];
      if (!bgwIx) throw new Error(`missing swap ix for offset ${offset}`);
      const bgwBytes = Buffer.from(bgwIx.data, "base64");
      expect(bgwBytes[8]).toBe(0);
      write(bgwBytes);
      bgwIx.data = bgwBytes.toString("base64");
      expect(parseBitgetSwap(bgw, REQ, acc, "bgwaggregator")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "platform_fee",
      });
    }

    // Non-zero data[8] with zero trailing fee bytes is accepted (byte[8] is not a fee flag)
    const bgwByte8 = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ data: string }> };
    };
    const ix8 = bgwByte8.data.instructionLists[3];
    if (!ix8) throw new Error("missing swap ix");
    const bytes8 = Buffer.from(ix8.data, "base64");
    bytes8.writeUInt8(1, 8);
    ix8.data = bytes8.toString("base64");
    expect(parseBitgetSwap(bgwByte8, REQ, acc, "bgwaggregator").ok).toBe(true);
  });

  it("decodes mainnet bgw v3 and v4 payloads, blocking trailing fees and malformed tails", () => {
    // Exact mainnet hex from cited tx 4N4S8yd... (SwapSplSplV3, 4 steps, data[8]===0, 50 bps @ tail)
    const mainnetV3 = Buffer.from(
      "4d639b2e421598ab002cf069a30000000064f91f43010000009ce9a7250100000004040000002502001027011500f0230127002003053900102732000000000000000000b3c0bd73eb9e55933c4d467533b4bc88",
      "hex",
    );
    expect(mainnetV3[8]).toBe(0);
    expect(checkBgwInstructionFees(mainnetV3, "bgw_spl_v3")).toBe("platform_fee");
    const zeroV3 = Buffer.from(mainnetV3);
    zeroV3.writeUInt16LE(0, 58); // zero 50 bps commission after 4*5B steps
    expect(checkBgwInstructionFees(zeroV3, "bgw_spl_v3")).toBeNull();
    // Truncated or extra trailing bytes fail closed as swap_data
    expect(checkBgwInstructionFees(zeroV3.subarray(0, zeroV3.length - 1), "bgw_spl_v3")).toBe(
      "swap_data",
    );

    // Exact mainnet hex from cited tx 2LJ7GcA... (SwapSplWhiteV4, 4 steps, data[8]===0, 50 bps @ +9)
    // Native protocol fee <= 100 bps (1.00%) is accepted; > 100 bps (101 bps) is refused.
    const mainnetV4 = Buffer.from(
      "9863aef360e0631a0006e4f1ca110200009dc420010000000024a50f01000000000404000000240200102700041c002d01002e2c00e32500043a001027000000000000000000003200000000000000000000000000000082c74d644db7e296b5407f6bf3f7dc71",
      "hex",
    );
    expect(mainnetV4[8]).toBe(0);
    expect(checkBgwInstructionFees(mainnetV4, "bgw_white_v4")).toBeNull();
    const overCapV4 = Buffer.from(mainnetV4);
    overCapV4.writeUInt16LE(101, 71); // 101 bps (> 1% cap) at +9 of 25-byte fee block
    expect(checkBgwInstructionFees(overCapV4, "bgw_white_v4")).toBe("platform_fee");
    const zeroV4 = Buffer.from(mainnetV4);
    zeroV4.writeUInt16LE(0, 71);
    expect(checkBgwInstructionFees(zeroV4, "bgw_white_v4")).toBeNull();
    // Non-zero fixed_fee at +1 of 25-byte fee block (as in VjCY7kXoTRTY) is refused
    const fixedFeeV4 = Buffer.from(zeroV4);
    fixedFeeV4.writeBigUInt64LE(1_084_091n, 63);
    expect(checkBgwInstructionFees(fixedFeeV4, "bgw_white_v4")).toBe("platform_fee");
    // Variable-length Option::Some step extra (16 B, as in 3dYe3VqN9uQd) decodes cleanly
    const someStepV4 = Buffer.concat([
      zeroV4.subarray(0, 34),
      Buffer.from([1, 0, 0, 0]), // 1 step
      Buffer.from([0x3a, 0x02, 0x00, 0x10, 0x27, 0x01]), // Option::Some
      Buffer.from([16, 0, 0, 0]), // 16-byte extra
      Buffer.alloc(16, 0xaa),
      Buffer.alloc(25, 0), // zero fee block
      Buffer.alloc(16, 0xbb), // trace_id
    ]);
    expect(checkBgwInstructionFees(someStepV4, "bgw_white_v4")).toBeNull();
    // Invalid Option tag (2) fails closed as swap_data
    const badOptV4 = Buffer.from(someStepV4);
    badOptV4[43] = 2;
    expect(checkBgwInstructionFees(badOptV4, "bgw_white_v4")).toBe("swap_data");
  });

  it("refuses sponsor, non-taker feePayer, executorAddress, or non-taker recipient", async () => {
    const acc = await accounts();
    for (const key of ["feePayer", "executorAddress", "fromAddress", "toAddress"]) {
      const json = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
        data: Record<string, unknown>;
      };
      json.data[key] = OTHER;
      expect(parseBitgetSwap(json, REQ, acc, "bgwaggregator")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "sponsor_or_recipient",
      });
    }
  });
});
