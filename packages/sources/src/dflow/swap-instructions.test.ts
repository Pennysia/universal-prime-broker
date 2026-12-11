import { readFileSync } from "node:fs";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import {
  parseDflowQuoteText,
  parseDflowSwapInstructions,
  parseDflowSwapInstructionsText,
} from "./parse";
import {
  DFLOW_CLOSE_EMPTY_TOKEN_ACCOUNT,
  DFLOW_CREATE_REFERRAL_ATA,
  DFLOW_INIT_MARKET_LEDGER,
  DFLOW_PROGRAM,
  DFLOW_SWAP,
  DFLOW_SWAP_WITH_DESTINATION,
  DFLOW_SWAP_WITH_DESTINATION_NATIVE,
  DFLOW_SWAP2,
  DFLOW_SWAP2_WITH_DESTINATION,
  DFLOW_SWAP2_WITH_DESTINATION_NATIVE,
  DFLOW_TRANSFER_FEE,
  DFLOW_TRANSFER_SOL,
  DFLOW_TRANSFER_TO_SPONSOR,
  DFLOW_UNWRAP_SOL,
  DFLOW_WITHDRAW_FEES,
  DFLOW_WRAP_SOL,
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

function readFixture(name: string): string {
  return readFileSync(new URL(name, FIXTURES), "utf8");
}

function loadSwapIxJson() {
  return JSON.parse(readFixture("swap-instructions-sol-usdc.constructed.json")) as Record<
    string,
    unknown
  >;
}

function encodeWhirlpoolAction(amount: bigint): Buffer {
  const act = Buffer.alloc(11);
  act.writeUInt8(0, 0);
  act.writeBigUInt64LE(amount, 1);
  act.writeUInt8(1, 9);
  act.writeUInt8(1, 10);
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
    const rawJson = loadSwapIxJson();
    const bh = (rawJson["blockhashWithMetadata"] as { blockhash?: unknown } | undefined)?.blockhash;
    expect(typeof bh === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(bh)).toBe(true);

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
    (json["swapInstruction"] as Record<string, unknown>)["data"] = encodeSwap(
      quote.out,
      solUsdcRequest.slippageBps,
      0,
    );
    expect(parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote).ok).toBe(true);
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
      const bytes = Buffer.alloc(36);
      Buffer.from(disc).copy(bytes, 0);
      (json["swapInstruction"] as Record<string, unknown>)["data"] = bytes.toString("base64");
      expect(parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "swap_instruction",
      });
    }
  });

  it("refuses non-zero platform_fee_bps, positive_slippage_fee_limit_pct, or mismatched tail", async () => {
    const { accounts, quote } = await quoteAndAccounts();
    const cases: [string, string][] = [
      [encodeSwap2(quote.out, 50, 5, 0), "platform_fee"],
      [encodeSwap2(quote.out, 50, 0, 5), "positive_slippage_fee"],
      [encodeSwap2(quote.out - 1n, 50, 0, 0), "swap_out"],
      [encodeSwap2(quote.out, 100, 0, 0), "swap_slippage"],
    ];
    for (const [data, reason] of cases) {
      const json = loadSwapIxJson();
      (json["swapInstruction"] as Record<string, unknown>)["data"] = data;
      expect(parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote)).toEqual({
        ok: false,
        status: "invalid_response",
        reason,
      });
    }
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

  it("accepts discardable compute-budget and taker idempotent ATA setup instructions", async () => {
    const { accounts, quote } = await quoteAndAccounts();
    const json = loadSwapIxJson();
    json["computeBudgetInstructions"] = [
      {
        programId: COMPUTE_BUDGET_PROGRAM,
        accounts: [],
        data: Buffer.from([2, 0x40, 0x0d, 0x03, 0x00]).toString("base64"),
      },
      {
        programId: COMPUTE_BUDGET_PROGRAM,
        accounts: [],
        data: Buffer.from([3, 1, 0, 0, 0, 0, 0, 0, 0]).toString("base64"),
      },
      {
        programId: COMPUTE_BUDGET_PROGRAM,
        accounts: [],
        data: Buffer.from([4, 0, 0, 4, 0]).toString("base64"),
      },
    ];
    expect(parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote).ok).toBe(true);
  });

  it("refuses missing/non-array aux fields, destination swaps, DFlow aux ops, transfers, and unknown programs", async () => {
    const { accounts, quote } = await quoteAndAccounts();
    const refuse = (json: Record<string, unknown>, reason: string) =>
      expect(parseDflowSwapInstructions(json, solUsdcRequest, accounts, quote)).toEqual({
        ok: false,
        status: "invalid_response",
        reason,
      });

    for (const field of ["computeBudgetInstructions", "setupInstructions", "cleanupInstructions"]) {
      const missing = loadSwapIxJson();
      delete missing[field];
      refuse(missing, "aux_instructions");
      refuse({ ...loadSwapIxJson(), [field]: null }, "aux_instructions");
    }

    const dflowIx = (disc: Uint8Array) => ({
      programId: DFLOW_PROGRAM,
      accounts: [{ pubkey: TAKER, isSigner: true, isWritable: false }],
      data: Buffer.from(disc).toString("base64"),
    });
    for (const disc of [
      DFLOW_SWAP,
      DFLOW_SWAP2,
      DFLOW_SWAP_WITH_DESTINATION,
      DFLOW_SWAP2_WITH_DESTINATION,
      DFLOW_SWAP_WITH_DESTINATION_NATIVE,
      DFLOW_SWAP2_WITH_DESTINATION_NATIVE,
    ]) {
      refuse({ ...loadSwapIxJson(), cleanupInstructions: [dflowIx(disc)] }, "multiple_swaps");
    }
    for (const disc of [
      DFLOW_TRANSFER_FEE,
      DFLOW_TRANSFER_TO_SPONSOR,
      DFLOW_CREATE_REFERRAL_ATA,
      DFLOW_WITHDRAW_FEES,
      DFLOW_TRANSFER_SOL,
      DFLOW_WRAP_SOL,
      DFLOW_UNWRAP_SOL,
      DFLOW_CLOSE_EMPTY_TOKEN_ACCOUNT,
      DFLOW_INIT_MARKET_LEDGER,
    ]) {
      refuse(
        { ...loadSwapIxJson(), setupInstructions: [dflowIx(disc)] },
        "aux_instruction_forbidden",
      );
    }

    const badSetupIxs = [
      // SPL Token Transfer
      {
        programId: TOKEN_PROGRAM,
        accounts: [{ pubkey: TAKER, isSigner: true, isWritable: false }],
        data: Buffer.from([3, 1, 0, 0, 0, 0, 0, 0, 0]).toString("base64"),
      },
      // System Transfer
      {
        programId: SYSTEM_PROGRAM,
        accounts: [{ pubkey: TAKER, isSigner: true, isWritable: true }],
        data: Buffer.from([2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]).toString("base64"),
      },
      // ATA CreateIdempotent for a foreign owner (e.g. referral fee account)
      {
        programId: ATA_PROGRAM,
        accounts: [
          { pubkey: TAKER, isSigner: true, isWritable: true },
          { pubkey: accounts.destination, isSigner: false, isWritable: true },
          { pubkey: SPONSOR, isSigner: false, isWritable: false },
          { pubkey: USDC, isSigner: false, isWritable: false },
          { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
          { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
        ],
        data: "AQ==",
      },
      // Unknown program (Referral program)
      {
        programId: "REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3",
        accounts: [{ pubkey: TAKER, isSigner: true, isWritable: true }],
        data: "AQ==",
      },
    ];
    for (const ix of badSetupIxs) {
      refuse({ ...loadSwapIxJson(), setupInstructions: [ix] }, "aux_instruction_forbidden");
    }

    // RequestHeapFrame (tag 1) refused in computeBudgetInstructions.
    refuse(
      {
        ...loadSwapIxJson(),
        computeBudgetInstructions: [
          {
            programId: COMPUTE_BUDGET_PROGRAM,
            accounts: [],
            data: Buffer.from([1, 0, 0, 1, 0]).toString("base64"),
          },
        ],
      },
      "aux_instruction_forbidden",
    );

    const withOther = loadSwapIxJson();
    withOther["otherInstructions"] = [dflowIx(DFLOW_UNWRAP_SOL)];
    refuse(withOther, "other_instructions");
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
