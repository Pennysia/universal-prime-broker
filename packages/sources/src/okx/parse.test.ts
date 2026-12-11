import { address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { bpsToPercent, parseOkxQuote, parseOkxSwapInstruction, percentToBps } from "./parse";
import { OKX_ROUTER_PROGRAM } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = address("J5CBzXpcYn6WR2JBah8zU4Yxct985CAFGwXRcFaX2pbS");

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function quoteFixture(): Record<string, unknown> {
  return structuredClone(
    loadFixture(FIXTURES, "quote-sol-usdc.constructed.json") as Record<string, unknown>,
  );
}

function buildFixture(): Record<string, unknown> {
  return structuredClone(
    loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as Record<string, unknown>,
  );
}

function encodeSwapData(
  discHex: string,
  amountIn: bigint,
  expectOut: bigint,
  slippageBps: number,
  tailHex = "",
): string {
  const tail = Buffer.from(tailHex, "hex");
  const buf = Buffer.alloc(38 + 4 + tail.length);
  Buffer.from(discHex, "hex").copy(buf, 0);
  buf.writeBigUInt64LE(42n, 8);
  buf.writeBigUInt64LE(amountIn, 16);
  buf.writeBigUInt64LE(expectOut, 24);
  buf.writeUInt16LE(slippageBps, 32);
  buf.writeUInt32LE(1, 34);
  buf.writeUInt8(1, 38);
  buf.writeUInt16LE(10_000, 39);
  buf.writeUInt8(1, 41);
  tail.copy(buf, 42);
  return buf.toString("base64");
}

describe("percentToBps and bpsToPercent", () => {
  it("converts exact bps and rejects sub-bp or out-of-range values", () => {
    expect(bpsToPercent(0)).toBe("0");
    expect(bpsToPercent(50)).toBe("0.5");
    expect(bpsToPercent(125)).toBe("1.25");
    expect(bpsToPercent(10_000)).toBeNull();
    expect(bpsToPercent(-1)).toBeNull();
    expect(percentToBps("0.5")).toBe(50);
    expect(percentToBps("100")).toBe(10_000);
    expect(percentToBps("0.005")).toBeNull();
    expect(percentToBps(0.5)).toBeNull();
  });
});

describe("parseOkxQuote", () => {
  it("parses the documented-schema quote fixture with bigint amounts and venue labels", () => {
    const res = parseOkxQuote(quoteFixture(), REQ);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.quote.out).toBe(14_250_000n);
    expect(res.quote.providerMin).toBe(14_178_750n);
    expect(res.quote.providerImpactPct).toBe(-0.02);
    expect(res.quote.route).toEqual([
      { venue: "Raydium CLMM", inMint: WSOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(res.quote.routeHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("reads u64 amounts above 2^53 as exact bigints and refuses JSON numbers", () => {
    const bigIn = 18_446_744_073_709_551_615n;
    const bigOut = 9_007_199_254_740_993n;
    const f = quoteFixture();
    const row = (f["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    row["fromTokenAmount"] = bigIn.toString();
    row["toTokenAmount"] = bigOut.toString();
    const parsed = parseOkxQuote(f, { ...REQ, amount: raw(bigIn) });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.quote.out).toBe(bigOut);

    const numAmount = quoteFixture();
    const numRow = (numAmount["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    numRow["toTokenAmount"] = 14250000;
    const refused = parseOkxQuote(numAmount, REQ);
    expect(refused).toEqual({ ok: false, status: "invalid_response", reason: "amounts" });
  });

  it("refuses honeypot and taxed tokens on top-level and hop tokens", () => {
    const honey = quoteFixture();
    const hRow = (honey["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    (hRow["toToken"] as Record<string, unknown>)["isHoneyPot"] = true;
    expect(parseOkxQuote(honey, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unsafe_token",
    });

    const taxed = quoteFixture();
    const tRow = (taxed["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    (tRow["fromToken"] as Record<string, unknown>)["taxRate"] = "0.01";
    expect(parseOkxQuote(taxed, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unsafe_token",
    });

    const hopTax = quoteFixture();
    const htRow = (hopTax["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    const hop = (htRow["dexRouterList"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    (hop["toToken"] as Record<string, unknown>)["taxRate"] = "0.05";
    expect(parseOkxQuote(hopTax, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "route_plan",
    });
  });

  it("fails closed when isHoneyPot or taxRate is missing or null on top-level or hop tokens", () => {
    const missingHoneypot = quoteFixture();
    const mhRow = (missingHoneypot["data"] as Record<string, unknown>[])[0] as Record<
      string,
      unknown
    >;
    delete (mhRow["fromToken"] as Record<string, unknown>)["isHoneyPot"];
    expect(parseOkxQuote(missingHoneypot, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unsafe_token",
    });

    const nullTax = quoteFixture();
    const ntRow = (nullTax["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    (ntRow["toToken"] as Record<string, unknown>)["taxRate"] = null;
    expect(parseOkxQuote(nullTax, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unsafe_token",
    });

    const missingTax = quoteFixture();
    const mtRow = (missingTax["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    delete (mtRow["fromToken"] as Record<string, unknown>)["taxRate"];
    expect(parseOkxQuote(missingTax, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unsafe_token",
    });

    const hopMissing = quoteFixture();
    const hmRow = (hopMissing["data"] as Record<string, unknown>[])[0] as Record<string, unknown>;
    const hmHop = (hmRow["dexRouterList"] as Record<string, unknown>[])[0] as Record<
      string,
      unknown
    >;
    delete (hmHop["fromToken"] as Record<string, unknown>)["isHoneyPot"];
    expect(parseOkxQuote(hopMissing, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "route_plan",
    });
  });
});

describe("parseOkxSwapInstruction", () => {
  it("extracts one swap instruction, discards setup/budget, and deduplicates ALTs", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const res = parseOkxSwapInstruction(buildFixture(), REQ, accounts);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.build.out).toBe(14_250_000n);
    expect(res.build.providerMin).toBe(14_178_750n);
    expect(res.build.swap.programAddress).toBe(OKX_ROUTER_PROGRAM);
    expect(res.build.lookupTables).toEqual([
      address("Ga7MuV4c198RzhFvvpEHFVLUHaEDAM1VqW2rr2sJqfxe"),
      address("2WejwkssZt7cd2At71Cc4yiev5cAKc5iZt3cZdyL5tkQ"),
    ]);
  });

  it("discards router create_token_account setup and refuses disallowed router instructions", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    const withSetup = buildFixture();
    const data = withSetup["data"] as Record<string, unknown>;
    const ixs = data["instructionLists"] as Record<string, unknown>[];
    ixs.unshift({
      programId: OKX_ROUTER_PROGRAM,
      accounts: [{ pubkey: TAKER, isSigner: true, isWritable: true }],
      data: Buffer.from("93f17b64f484ae76fd", "hex").toString("base64"),
    });
    expect(parseOkxSwapInstruction(withSetup, REQ, accounts).ok).toBe(true);

    for (const badDisc of [
      "3ec6d6c1d59f6cd2", // claim
      "8765e34498744609", // create_ata_with_close_authority
      "e455b9704e4f4d02", // set_token_ledger
      "245c93db1ab09f5a", // swap_tob_with_token_ledger
      "dfaad8eacc06f119", // swap_tob_with_receiver
      "4801d7f2084b36d8", // swap_tob_v2
      "bbc9d433109bec3c", // swap_toc
    ]) {
      const f = buildFixture();
      const d = f["data"] as Record<string, unknown>;
      const list = d["instructionLists"] as Record<string, unknown>[];
      (list[2] as Record<string, unknown>)["data"] = encodeSwapData(
        badDisc,
        REQ.amount,
        14_250_000n,
        50,
      );
      expect(parseOkxSwapInstruction(f, REQ, accounts)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "disallowed_discriminator",
      });
    }
  });

  it("refuses zero swaps, multiple swaps, and unknown programs", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    const none = buildFixture();
    const nIxs = (none["data"] as Record<string, unknown>)["instructionLists"] as unknown[];
    nIxs.pop();
    expect(parseOkxSwapInstruction(none, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "missing_swap",
    });

    const dup = buildFixture();
    const dIxs = (dup["data"] as Record<string, unknown>)["instructionLists"] as unknown[];
    dIxs.push(structuredClone(dIxs[2]));
    expect(parseOkxSwapInstruction(dup, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "multiple_swaps",
    });

    const foreign = buildFixture();
    const fIxs = (foreign["data"] as Record<string, unknown>)["instructionLists"] as unknown[];
    fIxs.push({
      programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
      accounts: [],
      data: "AQ==",
    });
    expect(parseOkxSwapInstruction(foreign, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unexpected_program",
    });
  });

  it("refuses sponsors, extra signers, and mismatched ATAs", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    const sponsorFrom = buildFixture();
    ((sponsorFrom["data"] as Record<string, unknown>)["tx"] as Record<string, unknown>)["from"] =
      OTHER;
    expect(parseOkxSwapInstruction(sponsorFrom, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "tx_from",
    });

    const extraSigner = buildFixture();
    const setupIx = (
      (extraSigner["data"] as Record<string, unknown>)["instructionLists"] as Record<
        string,
        unknown
      >[]
    )[1] as Record<string, unknown>;
    (setupIx["accounts"] as Record<string, unknown>[]).push({
      pubkey: OTHER,
      isSigner: true,
      isWritable: false,
    });
    expect(parseOkxSwapInstruction(extraSigner, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "extra_signer",
    });

    const badDst = buildFixture();
    const swapIx = (
      (badDst["data"] as Record<string, unknown>)["instructionLists"] as Record<string, unknown>[]
    )[2] as Record<string, unknown>;
    ((swapIx["accounts"] as Record<string, unknown>[])[2] as Record<string, unknown>)["pubkey"] =
      OTHER;
    expect(parseOkxSwapInstruction(badDst, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_destination",
    });
  });

  it("refuses platform/integrator fees and fee recipients, and accepts fee-free swap_tob_v3", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    const feeRecipient = buildFixture();
    const swapIx = (
      (feeRecipient["data"] as Record<string, unknown>)["instructionLists"] as Record<
        string,
        unknown
      >[]
    )[2] as Record<string, unknown>;
    ((swapIx["accounts"] as Record<string, unknown>[])[5] as Record<string, unknown>)["pubkey"] =
      OTHER;
    expect(parseOkxSwapInstruction(feeRecipient, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "fee_recipient",
    });

    const nonZeroFee = buildFixture();
    const feeSwap = (
      (nonZeroFee["data"] as Record<string, unknown>)["instructionLists"] as Record<
        string,
        unknown
      >[]
    )[2] as Record<string, unknown>;
    feeSwap["data"] = encodeSwapData(
      "aa2955b184501f35",
      REQ.amount,
      14_250_000n,
      50,
      "00000000010000", // platform_fee_rate = 1
    );
    expect(parseOkxSwapInstruction(nonZeroFee, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    const v3Ok = buildFixture();
    const v3Swap = (
      (v3Ok["data"] as Record<string, unknown>)["instructionLists"] as Record<string, unknown>[]
    )[2] as Record<string, unknown>;
    v3Swap["data"] = encodeSwapData(
      "0ebf2cf68ee1e09d",
      REQ.amount,
      14_250_000n,
      50,
      "000000000000", // flags=0, rates=[], trim=None
    );
    expect(parseOkxSwapInstruction(v3Ok, REQ, accounts).ok).toBe(true);

    const v3SomeZero = buildFixture();
    const v3SomeZeroSwap = (
      (v3SomeZero["data"] as Record<string, unknown>)["instructionLists"] as Record<
        string,
        unknown
      >[]
    )[2] as Record<string, unknown>;
    v3SomeZeroSwap["data"] = encodeSwapData(
      "0ebf2cf68ee1e09d",
      REQ.amount,
      14_250_000n,
      50,
      "0000000000010a000000", // flags=0, rates=[], trim=Some{trim_rate=10, charge_rate=0}
    );
    expect(parseOkxSwapInstruction(v3SomeZero, REQ, accounts).ok).toBe(true);

    const v3Charge = buildFixture();
    const v3Bad = (
      (v3Charge["data"] as Record<string, unknown>)["instructionLists"] as Record<string, unknown>[]
    )[2] as Record<string, unknown>;
    v3Bad["data"] = encodeSwapData(
      "0ebf2cf68ee1e09d",
      REQ.amount,
      14_250_000n,
      50,
      "0000000000010a000100", // flags=0, rates=[], trim=Some{trim_rate=10, charge_rate=1}
    );
    expect(parseOkxSwapInstruction(v3Charge, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    const v3MultiRate = buildFixture();
    const v3MultiSwap = (
      (v3MultiRate["data"] as Record<string, unknown>)["instructionLists"] as Record<
        string,
        unknown
      >[]
    )[2] as Record<string, unknown>;
    v3MultiSwap["data"] = encodeSwapData(
      "0ebf2cf68ee1e09d",
      REQ.amount,
      14_250_000n,
      50,
      "0102000000f40100000000000000", // flags=1, rates=[500, 0], trim=None
    );
    expect(parseOkxSwapInstruction(v3MultiRate, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });
  });
});
