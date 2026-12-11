import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { parseJsonExact } from "@upb/solana/json";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import {
  bpsToPercent,
  parseBinanceJson,
  parseBinanceQuote,
  parseBinanceSwapInstruction,
  percentToBps,
  rawExact,
} from "./parse";
import { BINANCE_ROUTER_PROGRAM, SWAP_WITH_POSITIVE_SLIPPAGE_V4 } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";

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

describe("Binance quote and swap-instruction parser", () => {
  it("converts slippage bps <-> percent strictly within 0..MAX_SLIPPAGE_BPS (1000 bps)", () => {
    expect(bpsToPercent(0)).toBe("0");
    expect(bpsToPercent(50)).toBe("0.5");
    expect(bpsToPercent(125)).toBe("1.25");
    expect(bpsToPercent(1_000)).toBe("10");
    expect(bpsToPercent(1_001)).toBeNull();
    expect(bpsToPercent(1_500)).toBeNull();
    expect(bpsToPercent(-1)).toBeNull();

    expect(percentToBps("0.5")).toBe(50);
    expect(percentToBps("100")).toBe(10_000);
    expect(percentToBps("0.005")).toBeNull();
    expect(percentToBps("not-a-pct")).toBeNull();

    // Direct parser call with slippage > MAX_SLIPPAGE_BPS fails closed instead of throwing.
    const json = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    expect(parseBinanceQuote(json, { ...REQ, slippageBps: 1_500 })).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "invalid_slippage",
    });
  });

  it("picks the highest SWAP route from /quote and ignores RFQ entries", () => {
    const json = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json");
    const parsed = parseBinanceQuote(json, REQ);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.vendorName).toBe("Jupiter");
    expect(parsed.quote.quoteId).toBe("q-docs-jupiter-0002");
    expect(parsed.quote.out).toBe(15_234_567n);
    expect(parsed.quote.providerMin).toBe(15_158_394n);
    expect(parsed.quote.route).toEqual([
      { venue: "Orca Whirlpools", inMint: WSOL, outMint: USDC, shareBps: 10_000 },
    ]);
  });

  it("returns no_route when /quote only contains RFQ entries or an empty list", () => {
    const rfqOnly = {
      code: 0,
      data: [
        (loadFixture(FIXTURES, "quote-sol-usdc.constructed.json") as { data: unknown[] }).data[0],
      ],
    };
    const res = parseBinanceQuote(rfqOnly, REQ);
    expect(res).toEqual({ ok: false, status: "no_route", reason: "no_swap_route" });
    expect(parseBinanceQuote({ code: 0, data: [] }, REQ)).toEqual({
      ok: false,
      status: "no_route",
      reason: "no_swap_route",
    });
  });

  it("fails closed as invalid_response on non-object entries or missing/unknown executionMode", () => {
    expect(parseBinanceQuote({ code: 0, data: [null] }, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "route_entry",
    });
    const base = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json") as {
      data: Record<string, unknown>[];
    };
    const missingMode = clone(base.data[2] as Record<string, unknown>);
    delete missingMode["executionMode"];
    expect(parseBinanceQuote({ code: 0, data: [missingMode] }, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "execution_mode",
    });
    const unknownMode = { ...missingMode, executionMode: "AMM" };
    expect(parseBinanceQuote({ code: 0, data: [unknownMode] }, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "execution_mode",
    });
  });

  it("refuses unreviewed vendors in /quote and /swap-instruction", async () => {
    const quoteFixture = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json") as {
      code: number;
      data: Record<string, unknown>[];
    };
    const unknownOnly = clone(quoteFixture);
    const jup = clone(unknownOnly.data[2] as Record<string, unknown>);
    jup["vendorName"] = "UnreviewedDex";
    unknownOnly.data = [jup];
    expect(parseBinanceQuote(unknownOnly, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unknown_vendor",
    });

    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const swapFixture = clone(
      loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as {
        data: { routerResult: Record<string, unknown> };
      },
    );
    swapFixture.data.routerResult["vendorName"] = "UnreviewedDex";
    expect(parseBinanceSwapInstruction(swapFixture, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unknown_vendor",
    });
  });

  it("parses /swap-instruction, discards setup/cleanup/BatchCreate, keeps one 0x11 swap and deduplicates ALTs", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const json = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json");
    const parsed = parseBinanceSwapInstruction(json, REQ, accounts);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.build.out).toBe(15_234_567n);
    expect(parsed.build.providerMin).toBe(15_158_394n);
    expect(parsed.build.vendorName).toBe("Jupiter");
    expect(parsed.build.swap.programAddress).toBe(BINANCE_ROUTER_PROGRAM);
    expect(parsed.build.swap.data[0]).toBe(SWAP_WITH_POSITIVE_SLIPPAGE_V4[0]);
    expect(parsed.build.lookupTables).toEqual(["4sKLJ1Qoudh8PJyqBeuKocYdsZvxTcRShUt9aKqwhgvC"]);
  });

  it("reads >2^53 token amounts as exact bigint from JSON source text without Number loss", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const largeReq: QuoteRequest = {
      sell: WSOL,
      buy: USDC,
      amount: raw(9_007_199_254_740_995n),
      slippageBps: 50,
      taker: TAKER,
    };
    // Canonical decimal string amounts > 2^53.
    const json = loadFixture(FIXTURES, "swap-instruction-large-amount.constructed.json");
    const parsed = parseBinanceSwapInstruction(json, largeReq, accounts);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.build.out).toBe(9_007_199_254_741_111n);
    expect(parsed.build.providerMin).toBe(8_962_163_258_467_405n);

    // Unquoted JSON integers > 2^53 parsed from JSON source text via parseBinanceJson.
    const rawJsonText = JSON.stringify(json)
      .replace('"9007199254740995"', "9007199254740995")
      .replace('"9007199254741111"', "9007199254741111")
      .replace('"8962163258467405"', "8962163258467405");
    const exactParsed = parseBinanceSwapInstruction(
      parseBinanceJson(rawJsonText),
      largeReq,
      accounts,
    );
    expect(exactParsed.ok).toBe(true);
    if (!exactParsed.ok) return;
    expect(exactParsed.build.out).toBe(9_007_199_254_741_111n);
    expect(exactParsed.build.providerMin).toBe(8_962_163_258_467_405n);

    // Without source support, unsafe integers (> 2^53) become UNSAFE_INTEGER and are refused.
    const noSource = parseJsonExact(rawJsonText, { source: false });
    expect(parseBinanceSwapInstruction(noSource, largeReq, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amounts",
    });
    expect(rawExact(9_007_199_254_740_992)).toBeNull();
  });

  it("refuses platform fees, honeypots, and taxed tokens", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const base = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as {
      data: { routerResult: Record<string, unknown>; tx: Record<string, unknown> };
    };

    const withFee = clone(base);
    withFee.data.routerResult["feeAmount"] = "100";
    expect(parseBinanceSwapInstruction(withFee, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    const withTxFee = clone(base);
    withTxFee.data.tx["feeAmount"] = "1";
    expect(parseBinanceSwapInstruction(withTxFee, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "platform_fee",
    });

    const withHoneypot = clone(base);
    (withHoneypot.data.routerResult["toToken"] as Record<string, unknown>)["isHoneyPot"] = true;
    expect(parseBinanceSwapInstruction(withHoneypot, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unsafe_token",
    });

    const withTax = clone(base);
    (withTax.data.routerResult["toToken"] as Record<string, unknown>)["taxRate"] = "0.01";
    expect(parseBinanceSwapInstruction(withTax, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unsafe_token",
    });
  });

  it("refuses sponsors, extra signers, multiple swaps, missing swap, and unexpected instructions", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const base = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as {
      data: {
        tx: Record<string, unknown>;
        instructionLists: {
          programId: string;
          accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
          data: string;
        }[];
      };
    };

    // Sponsor feePayer in tx.
    const withSponsor = clone(base);
    withSponsor.data.tx["feePayer"] = OTHER;
    expect(parseBinanceSwapInstruction(withSponsor, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "sponsor_fee_payer",
    });

    // Non-taker tx.from.
    const wrongFrom = clone(base);
    wrongFrom.data.tx["from"] = OTHER;
    expect(parseBinanceSwapInstruction(wrongFrom, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "tx_from",
    });

    // Non-Binance tx.to router program.
    const wrongTo = clone(base);
    wrongTo.data.tx["to"] = OTHER;
    expect(parseBinanceSwapInstruction(wrongTo, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "tx_to",
    });

    // Extra co-signer on swap instruction.
    const coSigner = clone(base);
    const swapIx = coSigner.data.instructionLists[4];
    if (swapIx?.accounts[0]) swapIx.accounts[0].isSigner = true;
    expect(parseBinanceSwapInstruction(coSigner, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "extra_signer",
    });

    // Two swap instructions.
    const twoSwaps = clone(base);
    if (twoSwaps.data.instructionLists[4]) {
      twoSwaps.data.instructionLists.push(clone(twoSwaps.data.instructionLists[4]));
    }
    expect(parseBinanceSwapInstruction(twoSwaps, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "multiple_swaps",
    });

    // Missing swap instruction (setup only).
    const noSwap = clone(base);
    noSwap.data.instructionLists = noSwap.data.instructionLists.slice(0, 1);
    expect(parseBinanceSwapInstruction(noSwap, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "missing_swap",
    });

    // System transfer to a third-party tip/fee recipient.
    const tipTransfer = clone(base);
    tipTransfer.data.instructionLists.push({
      programId: "11111111111111111111111111111111",
      accounts: [
        { pubkey: TAKER, isSigner: true, isWritable: true },
        { pubkey: OTHER, isSigner: false, isWritable: true },
      ],
      data: "AgAAAADh9QUAAAAA",
    });
    expect(parseBinanceSwapInstruction(tipTransfer, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unexpected_system_instruction",
    });

    // Disallowed router discriminator (e.g. 0x12).
    const badDisc = clone(base);
    if (badDisc.data.instructionLists[4]) {
      badDisc.data.instructionLists[4].data = Buffer.from([0x12, 0x00, 0x01]).toString("base64");
    }
    expect(parseBinanceSwapInstruction(badDisc, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "disallowed_discriminator",
    });
  });
});
