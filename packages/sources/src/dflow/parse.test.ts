import { readFileSync } from "node:fs";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { UNSAFE_INTEGER } from "@upb/solana/json";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import {
  parseDflowQuote,
  parseDflowQuoteText,
  parseDflowSwapInstructions,
  parseDflowSwapInstructionsText,
} from "./parse";
import {
  DFLOW_CREATE_REFERRAL_ATA,
  DFLOW_PROGRAM,
  DFLOW_SWAP,
  DFLOW_SWAP2,
  DFLOW_SWAP2_WITH_DESTINATION,
  DFLOW_SWAP2_WITH_DESTINATION_NATIVE,
  DFLOW_TRANSFER_FEE,
  DFLOW_TRANSFER_TO_SPONSOR,
  DFLOW_UNWRAP_SOL,
} from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SPONSOR = "11111111111111111111111111111112";

const solUsdcRequest: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const usdcSolRequest: QuoteRequest = {
  sell: USDC,
  buy: SOL,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function readFixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), "utf8");
}

function encodeWhirlpoolAction(amount: bigint): Buffer {
  const act = Buffer.alloc(11);
  act.writeUInt8(0, 0); // WhirlpoolsSwap
  act.writeBigUInt64LE(amount, 1);
  act.writeUInt8(1, 9); // a_to_b
  act.writeUInt8(1, 10); // orchestrator_flags
  return act;
}

function encodeSwap(
  quotedOut: bigint,
  slippageBps: number,
  platformFeeBps = 0,
  amount = 100_000_000n,
): string {
  const act = encodeWhirlpoolAction(amount);
  const buf = Buffer.alloc(8 + 4 + act.length + 12);
  Buffer.from(DFLOW_SWAP).copy(buf, 0);
  buf.writeUInt32LE(1, 8);
  act.copy(buf, 12);
  buf.writeBigUInt64LE(quotedOut, 12 + act.length);
  buf.writeUInt16LE(slippageBps, 20 + act.length);
  buf.writeUInt16LE(platformFeeBps, 22 + act.length);
  return buf.toString("base64");
}

function encodeSwap2(
  quotedOut: bigint,
  slippageBps: number,
  platformFeeBps = 0,
  posSlipPct = 0,
  amount = 100_000_000n,
): string {
  const act = encodeWhirlpoolAction(amount);
  const buf = Buffer.alloc(8 + 4 + act.length + 13);
  Buffer.from(DFLOW_SWAP2).copy(buf, 0);
  buf.writeUInt32LE(1, 8);
  act.copy(buf, 12);
  buf.writeBigUInt64LE(quotedOut, 12 + act.length);
  buf.writeUInt16LE(slippageBps, 20 + act.length);
  buf.writeUInt16LE(platformFeeBps, 22 + act.length);
  buf.writeUInt8(posSlipPct, 24 + act.length);
  return buf.toString("base64");
}

function loadSolUsdcJson() {
  return JSON.parse(readFixture("quote-sol-usdc.constructed.json")) as Record<string, unknown>;
}

function loadSwapIxJson() {
  return JSON.parse(readFixture("swap-instructions-sol-usdc.constructed.json")) as Record<
    string,
    unknown
  >;
}

describe("parseDflowQuote", () => {
  it("parses the constructed SOL → USDC fixture from JSON text", () => {
    const parsed = parseDflowQuoteText(
      readFixture("quote-sol-usdc.constructed.json"),
      solUsdcRequest,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(18_500_000n);
    expect(parsed.quote.providerMin).toBe(18_407_500n);
    expect(parsed.quote.providerImpactPct).toBeCloseTo(0.08, 6);
    expect(parsed.quote.route).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(parsed.quote.routeHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("parses a two-hop USDC → SOL fixture", () => {
    const parsed = parseDflowQuoteText(
      readFixture("quote-usdc-sol.constructed.json"),
      usdcSolRequest,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(540_000_000n);
    expect(parsed.quote.providerMin).toBe(537_300_000n);
    expect(parsed.quote.route).toHaveLength(2);
    expect(parsed.quote.route[0]?.venue).toBe("Meteora DLMM");
    expect(parsed.quote.route[1]?.venue).toBe("Raydium CLMM");
  });

  it("reads u64 amounts above 2^53 - 1 as exact bigints from JSON text", () => {
    const bigIn = 9_007_199_254_740_993n;
    const bigOut = 18_446_744_073_709_551_615n;
    const bigMin = (bigOut * 9_950n) / 10_000n;
    const text = JSON.stringify({
      ...loadSolUsdcJson(),
      inAmount: bigIn.toString(),
      outAmount: bigOut.toString(),
      otherAmountThreshold: bigMin.toString(),
      minOutAmount: bigMin.toString(),
      routePlan: [
        {
          venue: "Whirlpool",
          marketKey: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
          inputMint: SOL,
          outputMint: USDC,
          inAmount: bigIn.toString(),
          outAmount: bigOut.toString(),
          inputMintDecimals: 9,
          outputMintDecimals: 6,
        },
      ],
    });
    const parsed = parseDflowQuoteText(text, { ...solUsdcRequest, amount: raw(bigIn) });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(bigOut);
    expect(parsed.quote.providerMin).toBe(bigMin);
  });

  it("refuses numeric token amounts, UNSAFE_INTEGER, and malformed JSON", () => {
    const numericOut = { ...loadSolUsdcJson(), outAmount: 18500000 };
    expect(parseDflowQuote(numericOut, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amounts",
    });
    const unsafe = { ...loadSolUsdcJson(), contextSlot: UNSAFE_INTEGER };
    expect(parseDflowQuote(unsafe, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_unsafe",
    });
    expect(parseDflowQuoteText("{not json", solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "invalid_json",
    });
  });

  it("refuses platform fees, transfer fees, Jito bundle quotes, and minOut mismatches", () => {
    const withFee = {
      ...loadSolUsdcJson(),
      platformFee: { amount: "18500", feeBps: 10, mode: "outputMint" },
    };
    expect(parseDflowQuote(withFee, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    const zeroFee = {
      ...loadSolUsdcJson(),
      platformFee: { amount: "0", feeBps: 0, mode: "outputMint" },
    };
    expect(parseDflowQuote(zeroFee, solUsdcRequest).ok).toBe(true);

    const withTransferFee = { ...loadSolUsdcJson(), outTransferFee: "100" };
    expect(parseDflowQuote(withTransferFee, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transfer_fee",
    });

    const jito = { ...loadSolUsdcJson(), forJitoBundle: true };
    expect(parseDflowQuote(jito, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "for_jito_bundle",
    });

    const mismatchMin = { ...loadSolUsdcJson(), minOutAmount: "18407499" };
    expect(parseDflowQuote(mismatchMin, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_out_mismatch",
    });
  });

  it("maps zero output to no_route and refuses echo mismatches", () => {
    const zeroOut = {
      ...loadSolUsdcJson(),
      outAmount: "0",
      otherAmountThreshold: "0",
      minOutAmount: "0",
    };
    expect(parseDflowQuote(zeroOut, solUsdcRequest)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });

    const looseMin = {
      ...loadSolUsdcJson(),
      otherAmountThreshold: "18407499",
      minOutAmount: "18407499",
    };
    expect(parseDflowQuote(looseMin, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_below_floor",
    });

    const wrongSlippage = { ...loadSolUsdcJson(), slippageBps: 100 };
    expect(parseDflowQuote(wrongSlippage, solUsdcRequest)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "slippage_mismatch",
    });

    for (const badSlip of [undefined, null, "50", 50.5]) {
      const copy = loadSolUsdcJson();
      if (badSlip === undefined) delete copy["slippageBps"];
      else copy["slippageBps"] = badSlip;
      expect(parseDflowQuote(copy, solUsdcRequest)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "slippage_mismatch",
      });
    }
  });
});

describe("parseDflowSwapInstructions", () => {
  async function quoteAndAccounts() {
    const accounts = await takerAccounts(TAKER, SOL, USDC);
    if (accounts === null) throw new Error("reviewed mints");
    const quoted = parseDflowQuoteText(
      readFixture("quote-sol-usdc.constructed.json"),
      solUsdcRequest,
    );
    if (!quoted.ok) throw new Error(quoted.reason);
    return { accounts, quote: quoted.quote };
  }

  it("extracts the single swap2 instruction and lookup tables, discarding setup", async () => {
    const { accounts, quote } = await quoteAndAccounts();
    const parsed = parseDflowSwapInstructionsText(
      readFixture("swap-instructions-sol-usdc.constructed.json"),
      solUsdcRequest,
      accounts,
      quote,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.instructions.swap.programAddress).toBe(DFLOW_PROGRAM);
    expect(parsed.instructions.lookupTables).toEqual([
      "2immgwYNHBbyVQKVgCEkgWpi53bLwWNRMB5G2nbgYV17",
    ]);
  });

  it("also accepts the legacy swap (SwapParams) discriminator with matching tail args", async () => {
    const { accounts, quote } = await quoteAndAccounts();
    const json = loadSwapIxJson();
    const swap = json["swapInstruction"] as Record<string, unknown>;
    swap["data"] = encodeSwap(quote.out, solUsdcRequest.slippageBps, 0);
    const parsed = parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote);
    expect(parsed.ok).toBe(true);
  });

  it("refuses non-swap or destination discriminators on DFLOW_PROGRAM", async () => {
    const { accounts, quote } = await quoteAndAccounts();
    for (const disc of [
      DFLOW_SWAP2_WITH_DESTINATION,
      DFLOW_SWAP2_WITH_DESTINATION_NATIVE,
      DFLOW_UNWRAP_SOL,
      DFLOW_TRANSFER_FEE,
      DFLOW_TRANSFER_TO_SPONSOR,
    ]) {
      const json = loadSwapIxJson();
      const swap = json["swapInstruction"] as Record<string, unknown>;
      const bytes = Buffer.alloc(29);
      Buffer.from(disc).copy(bytes, 0);
      swap["data"] = bytes.toString("base64");
      expect(parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "swap_instruction",
      });
    }
  });

  it("refuses non-zero platform_fee_bps, positive_slippage_fee_limit_pct, or mismatched tail", async () => {
    const { accounts, quote } = await quoteAndAccounts();

    const withPlatformFee = loadSwapIxJson();
    (withPlatformFee["swapInstruction"] as Record<string, unknown>)["data"] = encodeSwap2(
      quote.out,
      50,
      5,
      0,
    );
    expect(parseDflowSwapInstructions(withPlatformFee, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    const withPosSlip = loadSwapIxJson();
    (withPosSlip["swapInstruction"] as Record<string, unknown>)["data"] = encodeSwap2(
      quote.out,
      50,
      0,
      5,
    );
    expect(parseDflowSwapInstructions(withPosSlip, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "positive_slippage_fee",
    });

    const wrongOut = loadSwapIxJson();
    (wrongOut["swapInstruction"] as Record<string, unknown>)["data"] = encodeSwap2(
      quote.out - 1n,
      50,
      0,
      0,
    );
    expect(parseDflowSwapInstructions(wrongOut, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_out",
    });

    const wrongSlip = loadSwapIxJson();
    (wrongSlip["swapInstruction"] as Record<string, unknown>)["data"] = encodeSwap2(
      quote.out,
      100,
      0,
      0,
    );
    expect(parseDflowSwapInstructions(wrongSlip, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_slippage",
    });
  });

  it("refuses a sponsor/extra signer in swapInstruction or setupInstructions", async () => {
    const { accounts, quote } = await quoteAndAccounts();

    const extraSwapSigner = loadSwapIxJson();
    const swapAccounts = (extraSwapSigner["swapInstruction"] as { accounts: unknown[] }).accounts;
    swapAccounts.push({ pubkey: SPONSOR, isSigner: true, isWritable: false });
    expect(parseDflowSwapInstructions(extraSwapSigner, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_signer",
    });

    const sponsoredSetup = loadSwapIxJson();
    const setupAccounts = (
      sponsoredSetup["setupInstructions"] as { accounts: Record<string, unknown>[] }[]
    )[0]?.accounts;
    if (setupAccounts?.[0]) setupAccounts[0]["pubkey"] = SPONSOR;
    expect(parseDflowSwapInstructions(sponsoredSetup, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "aux_signer",
    });
  });

  it("refuses fee/sponsor/duplicate swap instructions in setup or cleanup and non-empty otherInstructions", async () => {
    const { accounts, quote } = await quoteAndAccounts();

    for (const [disc, expected] of [
      [DFLOW_TRANSFER_FEE, "aux_fee_or_sponsor"],
      [DFLOW_TRANSFER_TO_SPONSOR, "aux_fee_or_sponsor"],
      [DFLOW_CREATE_REFERRAL_ATA, "aux_fee_or_sponsor"],
      [DFLOW_SWAP2, "multiple_swaps"],
    ] as const) {
      const json = loadSwapIxJson();
      json["cleanupInstructions"] = [
        {
          programId: DFLOW_PROGRAM,
          accounts: [{ pubkey: TAKER, isSigner: true, isWritable: false }],
          data: Buffer.from(disc).toString("base64"),
        },
      ];
      expect(parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: expected,
      });
    }

    const withOther = loadSwapIxJson();
    withOther["otherInstructions"] = [
      {
        programId: DFLOW_PROGRAM,
        accounts: [],
        data: Buffer.from(DFLOW_UNWRAP_SOL).toString("base64"),
      },
    ];
    expect(parseDflowSwapInstructions(withOther, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "other_instructions",
    });
  });

  it("refuses v1 transactionVersion, missing taker ATAs, or wrong swap program", async () => {
    const { accounts, quote } = await quoteAndAccounts();

    const v1 = { ...loadSwapIxJson(), transactionVersion: "v1" };
    expect(parseDflowSwapInstructions(v1, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transaction_version",
    });

    const missingSource = loadSwapIxJson();
    const metas = (missingSource["swapInstruction"] as { accounts: { pubkey: string }[] }).accounts;
    (missingSource["swapInstruction"] as { accounts: { pubkey: string }[] }).accounts =
      metas.filter((m) => m.pubkey !== accounts.source);
    expect(parseDflowSwapInstructions(missingSource, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_source",
    });

    const wrongProgram = loadSwapIxJson();
    (wrongProgram["swapInstruction"] as Record<string, unknown>)["programId"] =
      "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
    expect(parseDflowSwapInstructions(wrongProgram, solUsdcRequest, accounts, quote)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_program",
    });
  });
});
