import { describe, expect, it } from "vitest";
import { base58Encode } from "../model/base58";
import { decode, encode, parseWire } from "./codec";
import { FILL_ROW_EXAMPLE } from "./examples/report";
import {
  BuildRequestSchema,
  BuildTicketSchema,
  OrderViewSchema,
  SubmitRequestSchema,
} from "./order";
import {
  decodeBase64,
  encodeBase64,
  isSingleSignerTransaction,
  MAX_TRANSACTION_BYTES,
} from "./transaction";

// Constructed payloads (hand-made, not captured).
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const TAKER = "11111111111111111111111111111111";
const OFF_CURVE = "DjCPq5X1JVdPDCCxpu7fHdTDcDNrKjAouMPs78xKtPxG";
const SIG = base58Encode(new Uint8Array(64).fill(3));

/** A v0 transaction shape: [count][64-byte slot][0x80][required signers]...[body]. */
function tx(
  options: {
    count?: number;
    slot?: number;
    version?: number;
    signers?: number;
    size?: number;
  } = {},
) {
  const bytes = new Uint8Array(options.size ?? 300);
  bytes[0] = options.count ?? 1;
  bytes.fill(options.slot ?? 0, 1, 65);
  bytes[65] = options.version ?? 0x80;
  bytes[66] = options.signers ?? 1;
  bytes.fill(7, 67);
  return encodeBase64(bytes);
}

const terms = {
  sell: { mint: SOL, raw: "1000000000" },
  minOut: { mint: USDC, raw: "149250000" },
  expectedOut: { mint: USDC, raw: "150000000" },
  fees: [],
};

function ticket(overrides: Record<string, unknown> = {}) {
  return {
    orderId: "o_CONSTRUCTED_0000001",
    transaction: tx(),
    offerId: "jupiter:CONSTRUCTED-route-1",
    provider: "jupiter",
    terms,
    checks: [
      {
        id: "output_guard",
        ok: true,
        detail: "Lighthouse: output must rise by at least",
        amounts: [{ label: "At least", amount: { mint: USDC, raw: "149250000" } }],
      },
    ],
    expiresAt: 1_765_400_045_000,
    lastValidBlockHeight: "360000150",
    ...overrides,
  };
}

function view(overrides: Record<string, unknown> = {}) {
  return {
    orderId: "o_CONSTRUCTED_0000001",
    state: "submitted",
    taker: TAKER,
    provider: "jupiter",
    offerId: "jupiter:CONSTRUCTED-route-1",
    terms,
    checks: [],
    signature: SIG,
    failure: null,
    createdAt: 1_765_400_000_000,
    submittedAt: 1_765_400_010_000,
    settledAt: null,
    expiresAt: 1_765_400_045_000,
    receipt: null,
    ...overrides,
  };
}

const receipt = { orderId: "o_CONSTRUCTED_0000001", row: FILL_ROW_EXAMPLE };

describe("base64 transactions", () => {
  it("decodes canonical base64 only", () => {
    expect(decodeBase64("AQID")).toEqual(Uint8Array.of(1, 2, 3));
    for (const bad of ["AQI", "AQ=D", "AQID\n", "AQ==AQ==", "AR==", "A-_D", "%%%%"]) {
      expect(decodeBase64(bad)).toBeNull();
    }
  });

  it.each<[string, string, "empty" | "signed", boolean]>([
    ["unsigned ticket", tx(), "empty", true],
    ["signed", tx({ slot: 9 }), "signed", true],
    ["signed as a ticket", tx({ slot: 9 }), "empty", false],
    ["empty slot on submit", tx(), "signed", false],
    ["two signatures", tx({ count: 2 }), "empty", false],
    ["legacy message", tx({ version: 3 }), "empty", false],
    ["two required signers", tx({ signers: 2 }), "empty", false],
    ["one packet", tx({ size: MAX_TRANSACTION_BYTES }), "empty", true],
    ["above one packet", tx({ size: MAX_TRANSACTION_BYTES + 1 }), "empty", false],
    ["too short", tx({ size: 68 }), "empty", false],
    ["not base64", "not base64!", "empty", false],
  ])("%s", (_name, text, slot, valid) => {
    expect(isSingleSignerTransaction(text, slot)).toBe(valid);
  });
});

describe("order schemas", () => {
  it("build request needs an on-curve taker and nothing extra", () => {
    const body = { quoteId: "q_CONSTRUCTED_000001", offerId: "jupiter:r1", taker: TAKER };
    expect(parseWire(BuildRequestSchema, body).ok).toBe(true);
    expect(parseWire(BuildRequestSchema, { ...body, taker: OFF_CURVE }).ok).toBe(false);
    expect(parseWire(BuildRequestSchema, { ...body, minOut: "1" }).ok).toBe(false);
  });

  it("submit request takes a signed single-signer transaction", () => {
    expect(parseWire(SubmitRequestSchema, { signedTransaction: tx({ slot: 1 }) }).ok).toBe(true);
    expect(parseWire(SubmitRequestSchema, { signedTransaction: tx() }).ok).toBe(false);
  });

  it("round-trips a ticket with its block height as a bigint", () => {
    const parsed = parseWire(BuildTicketSchema, ticket());
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(parsed.value.lastValidBlockHeight).toBe(360_000_150n);
    expect(decode(BuildTicketSchema, encode(BuildTicketSchema, parsed.value))).toEqual(parsed);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a signed transaction", { transaction: tx({ slot: 1 }) }],
    ["a failed check", { checks: [{ id: "grammar", ok: false, detail: "x", amounts: [] }] }],
    ["an unknown check", { checks: [{ id: "vibes", ok: true, detail: "x", amounts: [] }] }],
    ["a check without amounts", { checks: [{ id: "grammar", ok: true, detail: "x" }] }],
    [
      "a negative check amount",
      {
        checks: [
          {
            id: "output_guard",
            ok: true,
            detail: "x",
            amounts: [{ label: "At least", amount: { mint: USDC, raw: "-1" } }],
          },
        ],
      },
    ],
    ["minimum above expected", { terms: { ...terms, minOut: { mint: USDC, raw: "150000001" } } }],
    ["minimum in another mint", { terms: { ...terms, minOut: { mint: SOL, raw: "1" } } }],
    ["minimum in a third mint", { terms: { ...terms, minOut: { mint: USDT, raw: "1" } } }],
    [
      "a buy mint equal to the sell mint",
      {
        terms: {
          ...terms,
          minOut: { mint: SOL, raw: "990000000" },
          expectedOut: { mint: SOL, raw: "1000000000" },
        },
      },
    ],
    ["a numeric block height", { lastValidBlockHeight: 360000150 }],
  ])("refuses a ticket with %s", (_name, overrides) => {
    expect(parseWire(BuildTicketSchema, ticket(overrides)).ok).toBe(false);
  });

  it("round-trips an order view", () => {
    const parsed = parseWire(OrderViewSchema, view());
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(decode(OrderViewSchema, encode(OrderViewSchema, parsed.value))).toEqual(parsed);
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ["failed with a reason", { state: "failed", failure: "min_not_met" }, true],
    ["failed without a reason", { state: "failed", failure: null }, false],
    ["a reason while submitted", { failure: "chain_error" }, false],
    ["an unknown reason", { state: "failed", failure: "bad_luck" }, false],
    ["landed without a signature", { state: "landed", signature: null }, false],
    ["built with no signature yet", { state: "built", signature: null, submittedAt: null }, true],
    ["landed with its receipt", { state: "landed", receipt }, true],
    ["a receipt before landing", { receipt }, false],
    [
      "a receipt of another order",
      { state: "landed", receipt: { ...receipt, orderId: "o_CONSTRUCTED_0000002" } },
      false,
    ],
  ])("order view %s", (_name, overrides, valid) => {
    expect(parseWire(OrderViewSchema, view(overrides)).ok).toBe(valid);
  });
});
