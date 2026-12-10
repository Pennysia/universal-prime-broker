import { describe, expect, it } from "vitest";
import { MAX_SLIPPAGE_BPS } from "../model/amount";
import { decode, encode, parseWire } from "./codec";
import {
  OfferSchema,
  QuoteBookSchema,
  QuoteQuerySchema,
  QuoteRequestSchema,
  quoteQuery,
} from "./quote";

// Constructed payloads (hand-made, not captured).
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TAKER = "11111111111111111111111111111111";
const OFF_CURVE = "DjCPq5X1JVdPDCCxpu7fHdTDcDNrKjAouMPs78xKtPxG";
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";

const request = { sell: SOL, buy: USDC, amount: "1000000000", slippageBps: 50, taker: null };

function offer(overrides: Record<string, unknown> = {}) {
  return {
    id: "jupiter:CONSTRUCTED-route-1",
    provider: "jupiter",
    sell: { mint: SOL, raw: "1000000000" },
    out: { mint: USDC, raw: "150000000" },
    floor: { raw: "149250000", enforcedBy: "lighthouse" },
    fees: [
      {
        kind: "tip",
        amount: { mint: SOL, raw: "5000" },
        basis: "exact",
        payer: "wallet",
        recoverable: false,
        to: POOL,
      },
    ],
    net: { gross: "150000000", fees: "750", net: "149999250", conversion: [] },
    vsMarket: { costCentiBps: "1200", reason: null, gateKnown: true },
    route: { hops: [{ venue: "Orca", inMint: SOL, outMint: USDC, shareBps: 10_000 }] },
    providerImpactPct: -0.01,
    quotedAt: 1_765_400_000_000,
    expiresAt: 1_765_400_010_000,
    ...overrides,
  };
}

function book(overrides: Record<string, unknown> = {}) {
  return {
    quoteId: "q_CONSTRUCTED_000001",
    request,
    createdAt: 1_765_400_000_000,
    expiresAt: 1_765_400_010_000,
    rankedBy: "net",
    offers: [offer()],
    outcomes: [
      { provider: "jupiter", status: "ok", ms: 312 },
      { provider: "raptor", status: "timeout", ms: null },
    ],
    reference: {
      sell: {
        value: { value: "150000000000000000000", base: SOL, quote: "usd" },
        source: { id: "coingecko", endpoint: "CG simple token price" },
        observedAt: 1_765_399_990_000,
        fetchedAt: 1_765_400_000_000,
      },
      buy: null,
      marketOut: null,
    },
    ...overrides,
  };
}

const query = (q: Record<string, string>) => parseWire(QuoteQuerySchema, q);
const base = { sell: SOL, buy: USDC, amount: "1000000000", slippageBps: "50" };

describe("quote request", () => {
  it.each([
    ["0", false],
    ["1", true],
    ["50", true],
    [String(MAX_SLIPPAGE_BPS), true],
    [String(MAX_SLIPPAGE_BPS + 1), false],
    ["2.5", false],
    ["050", false],
    ["-5", false],
  ])("slippage %s bps → %s", (bps, valid) => {
    expect(query({ ...base, slippageBps: bps }).ok).toBe(valid);
  });

  it("taker is optional and null when absent", () => {
    const parsed = query(base);
    expect(parsed).toEqual({ ok: true, value: { ...request, amount: 1_000_000_000n } });
    const withTaker = query({ ...base, taker: TAKER });
    expect(withTaker.ok && withTaker.value.taker).toBe(TAKER);
  });

  it("refuses an off-curve taker, a zero amount, equal mints and unknown params", () => {
    expect(query({ ...base, taker: OFF_CURVE }).ok).toBe(false);
    expect(query({ ...base, amount: "0" }).ok).toBe(false);
    expect(query({ ...base, buy: SOL }).ok).toBe(false);
    expect(query({ ...base, dexes: "Orca" }).ok).toBe(false);
  });

  it("quoteQuery is the inverse of the query schema", () => {
    for (const taker of [null, TAKER]) {
      const parsed = parseWire(QuoteRequestSchema, { ...request, taker });
      if (!parsed.ok) throw new Error(parsed.issues.join());
      const params = Object.fromEntries(quoteQuery(parsed.value));
      expect(query(params)).toEqual(parsed);
    }
  });

  it("the JSON form has the same bounds", () => {
    expect(parseWire(QuoteRequestSchema, { ...request, slippageBps: 0 }).ok).toBe(false);
    expect(parseWire(QuoteRequestSchema, { ...request, slippageBps: 1001 }).ok).toBe(false);
    expect(parseWire(QuoteRequestSchema, { ...request, taker: OFF_CURVE }).ok).toBe(false);
  });
});

describe("quote book", () => {
  it("round-trips a constructed book", () => {
    const parsed = parseWire(QuoteBookSchema, book());
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(parsed.value.offers[0]?.floor.raw).toBe(149_250_000n);
    expect(parsed.value.offers[0]?.providerImpactPct).toBe(-0.01);
    expect(decode(QuoteBookSchema, encode(QuoteBookSchema, parsed.value))).toEqual(parsed);
  });

  it("keeps unknown references and unpriced fees null", () => {
    const unpriced = offer({
      net: { gross: "150000000", fees: null, net: null, conversion: [] },
      vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
    });
    const parsed = parseWire(QuoteBookSchema, book({ rankedBy: "gross", offers: [unpriced] }));
    expect(parsed.ok && parsed.value.offers[0]?.net.net).toBeNull();
  });

  it("keeps net null when the fees exceed the gross (a dust quote)", () => {
    const dust = offer({
      out: { mint: USDC, raw: "1000" },
      floor: { raw: "995", enforcedBy: "lighthouse" },
      net: { gross: "1000", fees: "1500", net: null, conversion: [] },
    });
    const parsed = parseWire(OfferSchema, dust);
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(parsed.value.net).toMatchObject({ fees: 1500n, net: null });
    expect(decode(OfferSchema, encode(OfferSchema, parsed.value))).toEqual(parsed);
  });

  it("accepts fees equal to the gross with a net of 0", () => {
    const all = { net: { gross: "150000000", fees: "150000000", net: "0", conversion: [] } };
    expect(parseWire(OfferSchema, offer(all)).ok).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ["floor above out", { floor: { raw: "150000001", enforcedBy: "lighthouse" } }],
    [
      "net ≠ gross − fees",
      { net: { gross: "150000000", fees: "750", net: "150000000", conversion: [] } },
    ],
    ["net without fees", { net: { gross: "150000000", fees: null, net: "1", conversion: [] } }],
    ["fees without net", { net: { gross: "150000000", fees: "750", net: null, conversion: [] } }],
    [
      "net clamped to 0 under fees above the gross",
      { net: { gross: "150000000", fees: "150000001", net: "0", conversion: [] } },
    ],
    ["gross ≠ out", { net: { gross: "1", fees: null, net: null, conversion: [] } }],
    ["id of another provider", { id: "raptor:x" }],
    [
      "unknown vs-market reason",
      { vsMarket: { costCentiBps: null, reason: "guess", gateKnown: false } },
    ],
    ["another guard", { floor: { raw: "1", enforcedBy: "provider" } }],
    ["expired before quoted", { expiresAt: 1 }],
  ])("refuses an offer with %s", (_name, overrides) => {
    expect(parseWire(OfferSchema, offer(overrides)).ok).toBe(false);
  });

  it("refuses unknown statuses and duplicate offers", () => {
    const outcomes = [{ provider: "jupiter", status: "down", ms: null }];
    expect(parseWire(QuoteBookSchema, book({ outcomes })).ok).toBe(false);
    expect(parseWire(QuoteBookSchema, book({ offers: [offer(), offer()] })).ok).toBe(false);
  });

  it("refuses a book that expires before it was created", () => {
    const createdAt = 1_765_400_000_000;
    expect(parseWire(QuoteBookSchema, book({ expiresAt: createdAt })).ok).toBe(true);
    expect(parseWire(QuoteBookSchema, book({ expiresAt: createdAt - 1 })).ok).toBe(false);
  });
});
