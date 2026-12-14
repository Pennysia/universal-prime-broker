import { INDEX_LAG_MS, MAX_AGE_MS } from "@upb/core/model/observed";
import {
  BAND_FLOOR_CENTI_BPS,
  DUST_USD,
  IMPLAUSIBLE_BAND_FACTOR,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_FLAT_POINTS,
  MIN_REFERENCE_RESERVE_USD,
} from "@upb/core/report-math";

const usdWhole = (e18: bigint) =>
  `$${(e18 / 10n ** 18n).toString().replace(/\B(?=(\d{3})+$)/g, ",")}`;
const bpsWhole = (centi: bigint) => `${(centi / 100n).toString()} bps`;
const pctWhole = (centi: bigint) => `${(centi / 10_000n).toString()}%`;

export const OVERVIEW_CARDS = [
  {
    title: "Compare every venue live",
    body: "Aggregators, direct on-chain AMMs, RFQ makers, and perpetual venues quote concurrently. Spot offers rank strictly by net output reaching your wallet after network and protocol fees.",
    href: "/swap",
    cta: "Open Swap →",
  },
  {
    title: "Simulate & sign exact bytes",
    body: "Our server builds your transaction, checks every instruction against an allowlist, appends an on-chain minimum-output guard, and simulates via Solana RPC before you review and sign.",
    href: "/perps",
    cta: "Open Perps →",
  },
  {
    title: "Audit past fills anytime",
    body: "Enter any Solana wallet in Fill Report to benchmark settled swaps against CoinGecko and GeckoTerminal candles around the exact block timestamp with explicit uncertainty bands.",
    href: "/report",
    cta: "Open Fill Report →",
  },
] as const;

export const SAFETY_ROWS: readonly (readonly [string, string])[] = [
  [
    "On-chain minimum",
    "Every swap enforces your slippage minimum on-chain. If less would arrive, the transaction reverts and your tokens stay in your wallet.",
  ],
  [
    "Exact server bytes",
    "Submission accepts only a signature over the exact simulated message bytes stored by our server.",
  ],
  [
    "No standing approvals",
    "Transactions never add a token delegate, change an owner, or assign close authority away from your wallet.",
  ],
  [
    "Self-custodial wallet",
    "Sign in with Email, Google, or Apple for a Privy-protected Solana wallet you control and can export anytime.",
  ],
];

export const FEE_ROWS: readonly (readonly [string, string, string, boolean])[] = [
  [
    "Pennysia fee",
    "0% Pennysia fee",
    " — zero platform markup on spot swaps and perps orders.",
    true,
  ],
  [
    "Provider fee cap",
    "≤ 1.00%",
    " — already deducted inside quoted output and shown transparently per offer.",
    false,
  ],
  [
    "Solana network fee",
    "Live RPC",
    " — base + priority fee itemized before you sign so offers rank net of gas.",
    false,
  ],
  [
    "New token account",
    "~0.002 SOL",
    " — refundable Solana rent deposit when receiving a token for the first time.",
    false,
  ],
];

export const FAQ_ROWS: readonly (readonly [string, string])[] = [
  [
    "How do I sign in and fund my wallet?",
    "Sign in with Email, Google, or Apple to get a self-custodial Solana wallet protected by Privy. Deposit SOL or SPL tokens from any exchange or wallet, and export your private key anytime from the account menu.",
  ],
  [
    "Does Pennysia ever hold my funds or private keys?",
    "Never. Keys stay under your control, every order signs one exact simulated transaction, and there are no standing approvals or custodial balances.",
  ],
  [
    "Why did my quote expire or revert on-chain?",
    "Quotes expire quickly so you never sign stale prices. If the market moves below your signed minimum before landing, the on-chain guard reverts the swap and your tokens stay in your wallet.",
  ],
  [
    "Why are some rows unscored in Fill Report?",
    "Pennysia fails closed instead of guessing. Low-liquidity pools, wide candle bands, dust swaps, or missing fresh candles display the exact reason instead of a fabricated score.",
  ],
];

export const TROUBLE_ROWS: readonly (readonly [string, string])[] = [
  ["Offer expired", "Nothing was signed or sent — refresh the quote and confirm again."],
  [
    "Simulation rejected",
    "Pre-sign safety check or Solana RPC simulation rejected the route. Pick another venue or retry.",
  ],
  [
    "Pending confirmation",
    "Check your order page or Solscan before resubmitting; Solana blockhashes expire in 1–2 minutes.",
  ],
  [
    "Verify on Solscan",
    "Never share your private key or recovery phrase — only a public transaction signature is needed to verify settlement.",
  ],
];

export function buildMethodologyRows(
  spotCount: number,
  perpsCount: number,
): readonly (readonly [string, string])[] {
  return [
    [
      "Execution venues",
      `${spotCount} Solana spot sources and ${perpsCount} perpetual futures venues. Rankings are never sold or boosted.`,
    ],
    [
      "Market data",
      "Spot references, screener pools, and candles come from CoinGecko and GeckoTerminal (cached in memory ≤ 24h, never stored to disk). Balances, rent, and simulations come live from Solana RPC.",
    ],
    [
      "Offer ranking",
      `Ranked by net output whenever fees price against a fresh CoinGecko quote (≤ ${MAX_AGE_MS.shopGate / 1000}s old). When a fee cannot be priced, the book switches to gross ranking and labels it explicitly. All token math uses exact integer units end to end.`,
    ],
    [
      "Fill Report cascade",
      `1s candles (≤ ${MAX_AGE_MS.report1s / 1000}s), then 1m candles (≤ ${MAX_AGE_MS.report1m / 1000}s), then prior trades (≤ ${MAX_AGE_MS.reportTrade / 1000}s) after a ${INDEX_LAG_MS / 1000}s finality lag. Band floors: ${bpsWhole(BAND_FLOOR_CENTI_BPS.candles)} (${MIN_FLAT_POINTS}+ points) or ${bpsWhole(BAND_FLOOR_CENTI_BPS.prior_trade)} for prior trades.`,
    ],
    [
      "Fail-closed guards",
      `Rows stay unscored (with reason) if pool reserve < ${usdWhole(MIN_REFERENCE_RESERVE_USD)}, band > ${pctWhole(MAX_BAND_CENTI_BPS)}, sell value < ${usdWhole(DUST_USD)}, or gap exceeds max(${IMPLAUSIBLE_BAND_FACTOR} × band, ${pctWhole(IMPLAUSIBLE_FLOOR_CENTI_BPS)}).`,
    ],
  ];
}
