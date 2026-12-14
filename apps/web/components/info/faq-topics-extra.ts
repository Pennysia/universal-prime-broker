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
import type { FaqTopic } from "./faq-topics";

const usdWhole = (e18: bigint) =>
  `$${(e18 / 10n ** 18n).toString().replace(/\B(?=(\d{3})+$)/g, ",")}`;
const bpsWhole = (centi: bigint) => `${(centi / 100n).toString()} bps`;
const pctWhole = (centi: bigint) => `${(centi / 10_000n).toString()}%`;

/** Technical FAQ topics: Fees & Pricing, Safety & Security, Fill Report & Methodology, and Troubleshooting. */
export function buildTechnicalFaqTopics(): readonly FaqTopic[] {
  return [
    {
      id: "fees",
      label: "Fees & Pricing",
      subtitle: "Complete breakdown of platform fees, capped provider fees, gas, and Solana rent.",
      entries: [
        {
          id: "fee-breakdown",
          question: "What fees do I pay on a trade?",
          answer:
            "Every cost component is shown before you sign so offers compare strictly on what arrives in your wallet.",
          facts: [
            ["Pennysia fee", "0% — zero platform markup on spot swaps and perps orders."],
            [
              "Provider fee cap",
              "≤ 1.00% — any third-party venue or integrator fee is capped at 1%, already deducted inside quoted output, and displayed per offer.",
            ],
            [
              "Solana network fee",
              "Live base + priority fee read from Solana RPC and itemized before signing.",
            ],
            [
              "New token account rent",
              "~0.002 SOL refundable Solana deposit when receiving an SPL token for the first time.",
            ],
          ],
        },
        {
          id: "missing-fees",
          question: "What happens if a fee cannot be priced?",
          answer:
            "Pennysia fails closed instead of guessing. If a live SOL or token reference price is missing or stale, the offer book switches from net ranking to gross ranking and marks the missing fee explicitly.",
        },
      ],
    },
    {
      id: "safety",
      label: "Safety & Security",
      subtitle:
        "Non-custodial transaction checks, exact-byte signing, and fail-closed execution rules.",
      entries: [
        {
          id: "server-checks",
          question: "What safety checks run before I sign?",
          answer:
            "Every spot transaction passes strict server-side inspection and live Solana RPC simulation before your wallet is ever prompted.",
          facts: [
            [
              "Exact server bytes",
              "Submit only accepts a signature over the exact simulated message bytes stored by our server.",
            ],
            [
              "Program allowlist",
              "Instructions are validated against allowlisted Solana programs before simulation.",
            ],
            [
              "No standing approvals",
              "No transaction may add a token delegate, raise delegated amounts, change an owner, or assign close authority away from your wallet.",
            ],
            [
              "On-chain minimum guard",
              "Every swap enforces your minimum received amount directly on-chain.",
            ],
          ],
        },
        {
          id: "token-screening",
          question: "How does Pennysia surface token risk?",
          answer:
            "Token pages and the Pool Screener surface live CoinGecko and GeckoTerminal intelligence — including GT Score pillars, mint and freeze authority status, top-holder concentration, pool depth, and buy/sell flow — so you can inspect risk before sizing up.",
        },
      ],
    },
    {
      id: "methodology",
      label: "Fill Report & Methodology",
      subtitle:
        "How Pennysia benchmarks historical fills against CoinGecko and GeckoTerminal candles.",
      entries: [
        {
          id: "data-sources",
          question: "Where do market prices, pools, and candles come from?",
          answer:
            "Spot references, screener pools, and historical OHLCV candles come from CoinGecko and GeckoTerminal (cached strictly in memory for ≤ 24 hours, never stored to disk). Live wallet balances, token rent, and transaction simulations come directly from Solana RPC.",
        },
        {
          id: "fill-report-scoring",
          question: "How does Fill Report score my past swaps?",
          answer:
            "Fill Report compares your settled on-chain swap output against market candles observed around the block timestamp, always showing an explicit uncertainty band rather than a single fabricated point price.",
          facts: [
            [
              "Offer ranking freshness",
              `Net output ranking requires a fresh CoinGecko price ≤ ${MAX_AGE_MS.shopGate / 1000}s old; all token amounts use exact integer units end to end.`,
            ],
            [
              "Candle cascade",
              `1s candles (≤ ${MAX_AGE_MS.report1s / 1000}s), then 1m candles (≤ ${MAX_AGE_MS.report1m / 1000}s), then prior trades (≤ ${MAX_AGE_MS.reportTrade / 1000}s) after a ${INDEX_LAG_MS / 1000}s finality lag.`,
            ],
            [
              "Band floors",
              `${bpsWhole(BAND_FLOOR_CENTI_BPS.candles)} (${MIN_FLAT_POINTS}+ points) for candles or ${bpsWhole(BAND_FLOOR_CENTI_BPS.prior_trade)} for prior trades.`,
            ],
            [
              "Fail-closed guards",
              `Rows stay unscored with an explicit reason if pool reserve < ${usdWhole(MIN_REFERENCE_RESERVE_USD)}, band > ${pctWhole(MAX_BAND_CENTI_BPS)}, sell value < ${usdWhole(DUST_USD)}, or gap exceeds max(${IMPLAUSIBLE_BAND_FACTOR} × band, ${pctWhole(IMPLAUSIBLE_FLOOR_CENTI_BPS)}).`,
            ],
          ],
        },
      ],
    },
    {
      id: "troubleshooting",
      label: "Troubleshooting",
      subtitle:
        "Quick fixes for expired quotes, rejected simulations, and pending Solana confirmations.",
      entries: [
        {
          id: "offer-expired",
          question: "Why did I see 'Offer expired'?",
          answer:
            "Quotes are time-bounded to protect you from stale pricing. Nothing was signed or submitted on-chain — refresh the quote, review the new output, and confirm again.",
        },
        {
          id: "simulation-rejected",
          question: "Why was my transaction rejected in simulation?",
          answer:
            "Solana RPC simulation caught a revert before you spent gas — most commonly because pool liquidity moved past your slippage limit, a balance changed, or a venue route failed an instruction check. Select another competing venue or refresh and retry.",
        },
        {
          id: "pending-confirmation",
          question: "My transaction says 'Pending confirmation' — should I retry?",
          answer:
            "Wait before resubmitting. Check your order status page or inspect the signature on Solscan first; Solana blockhashes expire after roughly 1–2 minutes, after which an unlanded transaction can no longer execute.",
        },
        {
          id: "verify-solscan",
          question: "How do I independently verify a completed swap?",
          answer:
            "Open the transaction signature on Solscan or run your wallet address through Fill Report. Never share your private key or recovery phrase — a public wallet address or transaction signature is all that is ever needed.",
        },
      ],
    },
  ];
}
