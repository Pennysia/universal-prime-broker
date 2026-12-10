/**
 * CONSTRUCTED-EXAMPLE payloads: hand-made wire JSON for tests only. The rules test refuses any
 * import of an example from a non-test file (other examples included, so each file stands
 * alone), and the smoke test looks for the sentinel in production bundles; it sits in string
 * values so it survives minification.
 */
const SENTINEL = "CONSTRUCTED-EXAMPLE";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const T0 = 1_765_400_000_000;

const solUsd = {
  value: { value: "150000000000000000000", base: SOL, quote: "usd" },
  source: { id: "coingecko", endpoint: "CG simple token price" },
  observedAt: T0 - 40_000,
  fetchedAt: T0,
};

const usdcUsd = {
  value: { value: "1000000000000000000", base: USDC, quote: "usd" },
  source: { id: "coingecko", endpoint: "CG simple token price" },
  observedAt: T0 - 30_000,
  fetchedAt: T0,
};

const fees = [
  {
    kind: "base",
    amount: { mint: SOL, raw: "5000" },
    basis: "exact",
    payer: "wallet",
    recoverable: false,
    to: null,
  },
  {
    kind: "priority",
    amount: { mint: SOL, raw: "600" },
    basis: "estimated",
    payer: "wallet",
    recoverable: false,
    to: null,
  },
];

function offer(provider: string, out: string, floor: string, fee: string, cost: string) {
  return {
    id: `${provider}:${SENTINEL}-route`,
    provider,
    sell: { mint: SOL, raw: "1000000000" },
    out: { mint: USDC, raw: out },
    floor: { raw: floor, enforcedBy: "lighthouse" },
    fees,
    net: {
      gross: out,
      fees: fee,
      net: (BigInt(out) - BigInt(fee)).toString(),
      conversion: [solUsd],
    },
    vsMarket: { costCentiBps: cost, reason: null, gateKnown: true },
    route: { hops: [{ venue: "Orca", inMint: SOL, outMint: USDC, shareBps: 10_000 }] },
    providerImpactPct: null,
    quotedAt: T0,
    expiresAt: T0 + 10_000,
  };
}

export const QUOTE_REQUEST_EXAMPLE = {
  sell: SOL,
  buy: USDC,
  amount: "1000000000",
  slippageBps: 50,
  taker: null,
};

export const QUOTE_BOOK_EXAMPLE = {
  quoteId: `${SENTINEL}-quote-1`,
  request: QUOTE_REQUEST_EXAMPLE,
  createdAt: T0,
  expiresAt: T0 + 10_000,
  rankedBy: "net",
  offers: [
    offer("jupiter", "149880000", "149130600", "840", "800"),
    offer("raptor", "149810000", "149060950", "840", "1267"),
  ],
  outcomes: [
    { provider: "jupiter", status: "ok", ms: 284 },
    { provider: "raptor", status: "ok", ms: 412 },
    { provider: "raydium", status: "no_route", ms: 198 },
    { provider: "zerox", status: "needs_key", ms: null },
  ],
  reference: { sell: solUsd, buy: usdcUsd, marketOut: "150000000" },
};
