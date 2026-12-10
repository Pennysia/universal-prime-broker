/**
 * CONSTRUCTED-EXAMPLE payloads: hand-made wire JSON for tests only. The rules test refuses any
 * import of an example from a non-test file (other examples included, so each file stands
 * alone), and the smoke test looks for the sentinel in production bundles; it sits in string
 * values so it survives minification.
 */
import { base58Encode } from "../../model/base58";

const SENTINEL = "CONSTRUCTED-EXAMPLE";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** On the curve (the system program id), so it is accepted as a taker. Never signs. */
const WALLET = "11111111111111111111111111111111";
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const SIGNATURE = base58Encode(new Uint8Array(64).fill(9));
const T0 = 1_765_400_000_000;

function pairPrice(fetchedAt: number) {
  return {
    value: { value: "150000000000000000000", base: SOL, quote: USDC },
    source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
    observedAt: T0 - 4_000,
    fetchedAt,
  };
}

/** A fill made through us, landed and priced. */
export const FILL_ROW_EXAMPLE = {
  signature: SIGNATURE,
  slot: "380000000",
  blockTime: T0 + 60_000,
  wallet: WALLET,
  via: "upb",
  sell: { mint: SOL, raw: "1000000000", decimals: 9, program: "spl-token", symbol: "SOL" },
  buy: { mint: USDC, raw: "149870000", decimals: 6, program: "spl-token", symbol: "USDC" },
  venue: { programs: [POOL], label: `Jupiter (${SENTINEL})` },
  stages: {
    quoteMarket: {
      value: { value: "150000000000000000000", base: SOL, quote: "usd" },
      source: { id: "coingecko", endpoint: "CG simple token price" },
      observedAt: T0 - 40_000,
      fetchedAt: T0,
    },
    quoted: "149880000",
    builtMin: "149130600",
    simulated: "149875000",
    landed: "149870000",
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
  landedNet: "149869250",
  reference: {
    price: pairPrice(T0 + 200_000),
    ageUpperS: 64,
    bandCentiBps: "1500",
    evidence: {
      method: "pair_1m",
      pools: [POOL],
      tokenParam: [SOL],
      timeframe: "minute",
      lastCandleStart: T0 - 4_000,
      window: { from: T0 - 600_000, to: T0 + 60_000 },
      distinctPrices: 6,
      steppedBackFrom: null,
    },
    buyUsd: null,
  },
  unpricedReason: null,
  cost: {
    marketOut: "150000000",
    vsMarketCentiBps: "867",
    costUsd: null,
    feesUsd: null,
    lowerBoundCentiBps: "-633",
    class: "noise",
  },
  flags: [],
};

export const REPORT_SUMMARY_EXAMPLE = {
  scanned: { signatures: 12, swaps: 1, skipped: { transfer: 2, failed_tx: 1 } },
  priced: 1,
  unpriced: {},
  cost: null,
  improvement: null,
  net: null,
  noise: null,
  bandWorstCase: null,
  fees: null,
  medianCentiBps: "867",
  notionalWeightedCentiBps: "867",
  worst: { signature: SIGNATURE, lowerBoundCentiBps: "-633" },
  methods: { pair_1m: 1 },
  plan: "keyless",
  window: { from: T0 - 172_800_000, to: T0 + 300_000 },
  limits: { maxSwaps: 10, days: 2 },
};

export const REPORT_VIEW_EXAMPLE = {
  reportId: `${SENTINEL}-report-1`,
  wallet: WALLET,
  plan: "keyless",
  state: "done",
  progress: { done: 1, total: 1, estimateCalls: 3, nextPriceAt: null },
  rows: [FILL_ROW_EXAMPLE],
  summary: REPORT_SUMMARY_EXAMPLE,
  error: null,
  createdAt: T0 + 300_000,
};

export const CREATE_REPORT_RESPONSE_EXAMPLE = {
  reportId: `${SENTINEL}-report-1`,
  estimate: { calls: 3 },
};
