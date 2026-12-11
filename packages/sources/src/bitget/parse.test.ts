import { createHash } from "node:crypto";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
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
    expect(bpsToPercentNumber(-1)).toBeNull();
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

  it("parses the jupiter-router /swap fixture (shared_accounts_route_v2)", async () => {
    const acc = await accounts();
    const json = loadFixture(FIXTURES, "swap-jup-sol-usdc.constructed.json");
    const parsed = parseBitgetSwap(json, REQ, acc, "jupiter");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.build.swap.programAddress).toBe(BITGET_SWAP_PROGRAM);
    expect(parsed.build.spec.name).toBe("shared_accounts_route_v2");
    expect(parsed.build.lookupTables).toHaveLength(3);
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

  it("refuses platform fees, fee recipients, and non-zero instruction fee bytes", async () => {
    const acc = await accounts();

    // 1. Response-level feeRate / feeRecipient / swapFee
    for (const patch of [
      { feeRate: 0.003 },
      { feeRecipientEnabled: true },
      { feeRecipientAddress: OTHER },
      { swapFee: { feeRate: "0.005", feeDueAmount: "100" } },
    ]) {
      const json = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
        data: Record<string, unknown>;
      };
      Object.assign(json.data, patch);
      const res = parseBitgetSwap(json, REQ, acc, "bgwaggregator");
      expect(res.ok).toBe(false);
    }

    // 2. Non-zero platform_fee_bps in shared_accounts_route_v2 (matches Bitget docs example with 50 bps)
    const jup = clone(loadFixture(FIXTURES, "swap-jup-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ data: string }> };
    };
    const swapIx = jup.data.instructionLists[1];
    if (!swapIx) throw new Error("missing swap ix");
    const bytes = Buffer.from(swapIx.data, "base64");
    bytes.writeUInt16LE(50, 27);
    swapIx.data = bytes.toString("base64");
    expect(parseBitgetSwap(jup, REQ, acc, "jupiter")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    // 3. Non-zero fee_flag in swap_spl_spl_v3
    const bgw = clone(loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json")) as {
      data: { instructionLists: Array<{ data: string }> };
    };
    const bgwIx = bgw.data.instructionLists[3];
    if (!bgwIx) throw new Error("missing swap ix");
    const bgwBytes = Buffer.from(bgwIx.data, "base64");
    bgwBytes.writeUInt8(1, 8);
    bgwIx.data = bgwBytes.toString("base64");
    expect(parseBitgetSwap(bgw, REQ, acc, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });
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
