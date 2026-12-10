import { describe, expect, it } from "vitest";
import { base58Encode } from "../model/base58";
import { decode, encode, parseWire } from "./codec";
import {
  CreateReportRequestSchema,
  CreateReportResponseSchema,
  FillRowSchema,
  ReportSummarySchema,
  ReportViewSchema,
} from "./report";

// Constructed payloads (hand-made, not captured).
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WALLET = "11111111111111111111111111111111";
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const SIG = base58Encode(new Uint8Array(64).fill(9));

function price(value: string, base: string, quote: string) {
  return {
    value: { value, base, quote },
    source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
    observedAt: 1_765_400_000_000,
    fetchedAt: 1_765_400_030_000,
  };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    signature: SIG,
    slot: "380000000",
    blockTime: 1_765_400_060_000,
    wallet: WALLET,
    via: "external",
    sell: { mint: SOL, raw: "1000000000", decimals: 9, program: "spl-token", symbol: "SOL" },
    buy: { mint: USDC, raw: "149500000", decimals: 6, program: "spl-token", symbol: null },
    venue: { programs: [POOL], label: "Jupiter" },
    stages: {
      quoteMarket: null,
      quoted: null,
      builtMin: null,
      simulated: null,
      landed: "149500000",
    },
    fees: [
      {
        kind: "base",
        amount: { mint: SOL, raw: "5000" },
        basis: "exact",
        payer: "wallet",
        recoverable: false,
        to: null,
      },
    ],
    landedNet: "149499250",
    reference: {
      price: price("150000000000000000000", SOL, USDC),
      ageUpperS: 64,
      bandCentiBps: "1200",
      evidence: {
        method: "pair_1m",
        pools: [POOL],
        tokenParam: [SOL],
        timeframe: "minute",
        lastCandleStart: 1_765_399_996_000,
        window: { from: 1_765_399_000_000, to: 1_765_400_000_000 },
        distinctPrices: 4,
        steppedBackFrom: null,
      },
      buyUsd: price("1000000000000000000", USDC, "usd"),
    },
    unpricedReason: null,
    cost: {
      marketOut: "150000000",
      vsMarketCentiBps: "33333",
      costUsd: "500000000000000000",
      feesUsd: null,
      lowerBoundCentiBps: "32133",
      class: "cost",
    },
    flags: [],
    ...overrides,
  };
}

function summary(overrides: Record<string, unknown> = {}) {
  return {
    scanned: { signatures: 40, swaps: 1, skipped: { transfer: 3 } },
    priced: 1,
    unpriced: {},
    cost: { value: "500000000000000000", rows: 1 },
    improvement: null,
    net: { value: "500000000000000000", rows: 1 },
    noise: null,
    bandWorstCase: { value: "180000000000000000", rows: 1 },
    fees: null,
    medianCentiBps: "33333",
    notionalWeightedCentiBps: "33333",
    worst: { signature: SIG, lowerBoundCentiBps: "32133" },
    methods: { pair_1m: 1 },
    plan: "keyless",
    window: { from: 1_765_227_000_000, to: 1_765_400_000_000 },
    limits: { maxSwaps: 10, days: 2 },
    ...overrides,
  };
}

function view(overrides: Record<string, unknown> = {}) {
  return {
    reportId: "r_CONSTRUCTED_0001",
    wallet: WALLET,
    plan: "keyless",
    state: "done",
    progress: { done: 1, total: 1, estimateCalls: 4, nextPriceAt: null },
    rows: [row()],
    summary: summary(),
    error: null,
    createdAt: 1_765_400_100_000,
    ...overrides,
  };
}

describe("report schemas", () => {
  it("parses a constructed report view into bigints", () => {
    const parsed = parseWire(ReportViewSchema, view());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const first = parsed.value.rows[0];
    expect(first?.slot).toBe(380_000_000n);
    expect(first?.stages.landed).toBe(149_500_000n);
    expect(first?.reference?.bandCentiBps).toBe(1200n);
    expect(parsed.value.summary?.scanned.skipped).toEqual({ transfer: 3 });
  });

  it("round-trips through the codec", () => {
    const parsed = parseWire(ReportViewSchema, view());
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(decode(ReportViewSchema, encode(ReportViewSchema, parsed.value))).toEqual(parsed);
  });

  it("parses an unpriced row and a queued view without a summary", () => {
    const unpriced = row({ reference: null, unpricedReason: "no_pool" });
    expect(parseWire(FillRowSchema, unpriced).ok).toBe(true);
    const queued = view({ state: "queued", rows: [], summary: null });
    expect(parseWire(ReportViewSchema, queued).ok).toBe(true);
  });

  it("round-trips the guard reasons (decision 0006) on rows and in the summary", () => {
    const blank = {
      marketOut: null,
      vsMarketCentiBps: null,
      costUsd: null,
      feesUsd: null,
      lowerBoundCentiBps: null,
      class: null,
    };
    for (const reason of ["volatile", "dust", "not_comparable"]) {
      // A guarded row keeps its reference (and band) for the drawer, but no cost.
      const parsed = parseWire(FillRowSchema, row({ unpricedReason: reason, cost: blank }));
      if (!parsed.ok) throw new Error(parsed.issues.join());
      expect(parsed.value.unpricedReason).toBe(reason);
      expect(parsed.value.reference?.bandCentiBps).toBe(1200n);
      expect(decode(FillRowSchema, encode(FillRowSchema, parsed.value))).toEqual(parsed);
    }
    const counted = summary({ priced: 0, unpriced: { volatile: 2, dust: 1, not_comparable: 3 } });
    const parsed = parseWire(ReportSummarySchema, counted);
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(parsed.value.unpriced).toEqual({ volatile: 2, dust: 1, not_comparable: 3 });
    expect(decode(ReportSummarySchema, encode(ReportSummarySchema, parsed.value))).toEqual(parsed);
  });

  it("refuses unknown reasons, states and codes", () => {
    expect(parseWire(FillRowSchema, row({ unpricedReason: "guessed" })).ok).toBe(false);
    expect(parseWire(ReportSummarySchema, summary({ unpriced: { guessed: 1 } })).ok).toBe(false);
    expect(
      parseWire(
        ReportSummarySchema,
        summary({ scanned: { signatures: 1, swaps: 0, skipped: { odd: 1 } } }),
      ).ok,
    ).toBe(false);
    expect(parseWire(ReportViewSchema, view({ state: "paused" })).ok).toBe(false);
    expect(parseWire(ReportViewSchema, view({ error: "teapot" })).ok).toBe(false);
  });

  it("preserves null totals: an empty set is null, never 0", () => {
    const empty = summary({
      priced: 0,
      cost: null,
      improvement: null,
      net: null,
      noise: null,
      bandWorstCase: null,
      fees: null,
      medianCentiBps: null,
      notionalWeightedCentiBps: null,
      worst: null,
      methods: {},
    });
    const parsed = parseWire(ReportSummarySchema, empty);
    if (!parsed.ok) throw new Error(parsed.issues.join());
    expect(parsed.value.cost).toBeNull();
    expect(parsed.value.net).toBeNull();
    const again = JSON.parse(encode(ReportSummarySchema, parsed.value)) as Record<string, unknown>;
    expect(again["cost"]).toBeNull();
    expect(again["fees"]).toBeNull();
    expect(parseWire(ReportSummarySchema, summary({ cost: undefined })).ok).toBe(false);
  });

  it("refuses a zero band, a reversed window and amounts as numbers", () => {
    const zeroBand = row();
    (zeroBand.reference as { bandCentiBps: string }).bandCentiBps = "0";
    expect(parseWire(FillRowSchema, zeroBand).ok).toBe(false);
    expect(parseWire(ReportSummarySchema, summary({ window: { from: 2, to: 1 } })).ok).toBe(false);
    expect(parseWire(FillRowSchema, row({ landedNet: 149499250 })).ok).toBe(false);
  });

  it("refuses evidence without a pool", () => {
    const noPool = row();
    (noPool.reference as { evidence: { pools: string[] } }).evidence.pools = [];
    expect(parseWire(FillRowSchema, noPool).ok).toBe(false);
  });

  it("create request takes any address and nothing else", () => {
    expect(parseWire(CreateReportRequestSchema, { wallet: WALLET }).ok).toBe(true);
    expect(parseWire(CreateReportRequestSchema, { wallet: "nope" }).ok).toBe(false);
    expect(parseWire(CreateReportRequestSchema, { wallet: WALLET, plan: "analyst" }).ok).toBe(
      false,
    );
    const response = { reportId: "r_CONSTRUCTED_0001", estimate: { calls: 12 } };
    expect(parseWire(CreateReportResponseSchema, response)).toEqual({ ok: true, value: response });
  });
});
