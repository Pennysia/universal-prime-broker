import { address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { type TakerAccounts, takerAccounts } from "../accounts";
import { parseRaptorInstructions, raptorInstructionsBody } from "./instructions";
import { parseRaptorQuote, type RaptorQuote } from "./quote";
import { decodeRaptorSwap } from "./swap-data";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

type Meta = { pubkey: string; isSigner: boolean; isWritable: boolean };
type Json = Record<string, unknown> & { swapInstruction: { accounts: Meta[]; data: string } };
const capture = () =>
  loadFixture(FIXTURES, "swap-instructions-sol-usdc.capture-2026-12-11.json") as Json;

function kept(): RaptorQuote {
  const parsed = parseRaptorQuote(
    loadFixture(FIXTURES, "quote-sol-usdc.capture-2026-12-11.json"),
    request,
  );
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.quote;
}

async function accounts(): Promise<TakerAccounts> {
  const found = await takerAccounts(TAKER, SOL, USDC);
  if (found === null) throw new Error("reviewed mints");
  return found;
}

/** Rewrites bytes of the swap data; a negative offset counts from the end. */
function patchData(json: Json, at: number, bytes: number[]): Json {
  const data = Buffer.from(json.swapInstruction.data, "base64");
  data.set(bytes, at < 0 ? data.length + at : at);
  json.swapInstruction.data = data.toString("base64");
  return json;
}

function setAccount(json: Json, i: number, meta: Partial<Meta>): Json {
  const current = json.swapInstruction.accounts[i];
  if (current === undefined) throw new Error("no account");
  json.swapInstruction.accounts[i] = { ...current, ...meta };
  return json;
}

describe("decodeRaptorSwap", () => {
  it("decodes the captured swap data to the last byte", () => {
    const data = new Uint8Array(Buffer.from(capture().swapInstruction.data, "base64"));
    expect(decodeRaptorSwap(data)).toEqual({
      amountIn: 100_000_000n,
      expectAmountOut: 5_903_422n,
      minReturn: 5_873_904n,
      routes: 1,
      feeBps: 0,
      chargeBps: 0,
      unwrapSol: false,
    });
    expect(decodeRaptorSwap(new Uint8Array([...data, 0]))).toBeNull();
    expect(decodeRaptorSwap(data.subarray(0, data.length - 1))).toBeNull();
  });
});

describe("parseRaptorInstructions", () => {
  it("keeps only the swap, with the re-planned quote's amounts", async () => {
    const parsed = parseRaptorInstructions(capture(), request, await accounts(), kept());
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.parts.quotedOut).toBe(5_902_733n);
    expect(parsed.parts.providerMin).toBe(5_873_904n);
    expect(parsed.parts.swap.programAddress).toBe("RaptorD5ojtsqDDtJeRsunPLg6GvLYNnwKJWxYE4m87");
    expect(parsed.parts.swap.accounts[0]).toEqual({ address: TAKER, role: "ws" });
    expect(parsed.parts.lookupTables).toHaveLength(4);
    expect(parsed.parts.lookupTables[0]).toBe(
      address("QB8tjg7FHsVMqSjPJgsfYsXqH5CoyYG73ynvqCbBQ6D"),
    );
  });

  it("uses the kept quote when Raptor does not re-plan", async () => {
    const { quoteResponse: _, ...json } = capture();
    const parsed = parseRaptorInstructions(json, request, await accounts(), kept());
    expect(parsed).toMatchObject({ ok: true, parts: { quotedOut: 5_903_422n } });
  });

  it("asks without SOL wrapping, as V0, with JIT routing off", () => {
    expect(raptorInstructionsBody(address(TAKER), { a: 1 })).toEqual({
      userPublicKey: TAKER,
      quoteResponse: { a: 1 },
      jitRouting: "false",
      wrapUnwrapSol: false,
      txVersion: "V0",
    });
  });

  it.each<[string, (j: Json) => Json, string]>([
    ["a JIT swap", (j) => ({ ...j, topLevelOnly: true }), "top_level_only"],
    [
      "a token ledger",
      (j) => ({ ...j, tokenLedgerInstruction: j.swapInstruction }),
      "token_ledger",
    ],
    ["a tip", (j) => ({ ...j, tipInstruction: j.swapInstruction }), "tip"],
    [
      "a re-plan with a platform fee",
      (j) => ({
        ...j,
        quoteResponse: { ...(j["quoteResponse"] as object), platformFee: { feeBps: 5 } },
      }),
      "platform_fee",
    ],
    [
      "another program",
      (j) => ({ ...j, swapInstruction: { ...j.swapInstruction, programId: SOL } }),
      "swap_program",
    ],
    [
      "the jit_swap instruction",
      (j) => patchData(j, 0, [0x15, 0xf3, 0x76, 0x68, 0x1a, 0x9f, 0x75, 0xe1]),
      "swap_instruction",
    ],
    ["a fee in the swap data", (j) => patchData(j, -14, [10, 0]), "platform_fee"],
    ["a charge in the swap data", (j) => patchData(j, -11, [1, 0]), "platform_fee"],
    ["an unwrap inside the swap", (j) => patchData(j, -9, [1]), "unwrap_sol"],
    ["another amount in", (j) => patchData(j, 8, [1]), "swap_amount"],
    ["another minimum", (j) => patchData(j, 24, [1]), "swap_min"],
    ["a fee wallet", (j) => setAccount(j, 5, { pubkey: TAKER }), "fee_wallet"],
    ["another destination", (j) => setAccount(j, 2, { pubkey: TAKER }), "swap_destination"],
    ["a read-only destination", (j) => setAccount(j, 2, { isWritable: false }), "swap_destination"],
    ["another source", (j) => setAccount(j, 1, { pubkey: TAKER }), "swap_source"],
    ["another payer", (j) => setAccount(j, 0, { pubkey: USDC }), "swap_signer"],
    ["a second signer", (j) => setAccount(j, 6, { isSigner: true }), "swap_signer"],
    [
      "swapped mints",
      (j) => setAccount(setAccount(j, 3, { pubkey: USDC }), 4, { pubkey: SOL }),
      "swap_mints",
    ],
    ["a bad table", (j) => ({ ...j, addressLookupTableAddresses: ["x"] }), "lookup_tables"],
  ])("refuses %s", async (_, change, reason) => {
    const parsed = parseRaptorInstructions(change(capture()), request, await accounts(), kept());
    expect(parsed).toMatchObject({ ok: false, status: "invalid_response", reason });
  });
});
