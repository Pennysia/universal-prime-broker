import { buildTechnicalFaqTopics } from "./faq-topics-extra";

export type FaqTopicId =
  | "faq"
  | "getting-started"
  | "swaps"
  | "perps"
  | "fees"
  | "safety"
  | "methodology"
  | "troubleshooting";

export interface FaqEntry {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
  readonly steps?: readonly string[];
  readonly facts?: readonly (readonly [string, string])[];
}

export interface FaqTopic {
  readonly id: FaqTopicId;
  readonly label: string;
  readonly subtitle: string;
  readonly entries: readonly FaqEntry[];
}

const VALID_TOPICS: ReadonlySet<string> = new Set<FaqTopicId>([
  "faq",
  "getting-started",
  "swaps",
  "perps",
  "fees",
  "safety",
  "methodology",
  "troubleshooting",
]);

export function resolveFaqTopic(search: string, hash: string): FaqTopicId | "all" {
  const qs = new URLSearchParams(search);
  const raw = (qs.get("topic") ?? qs.get("tab") ?? hash.replace(/^#/, "")).trim().toLowerCase();
  if (raw === "all") return "all";
  if (raw === "overview" || raw === "help") return "faq";
  if (raw === "trouble") return "troubleshooting";
  return VALID_TOPICS.has(raw) ? (raw as FaqTopicId) : "faq";
}

/** Builds all Pennysia Guide & FAQ topics using live venue counts and core report thresholds. */
export function buildFaqTopics(spotCount: number, perpsCount: number): readonly FaqTopic[] {
  return [
    {
      id: "faq",
      label: "Frequently Asked Questions",
      subtitle: "Core answers about how Pennysia works, custody, fees, and live routing.",
      entries: [
        {
          id: "what-is-pennysia",
          question: "What is Pennysia?",
          answer: `Pennysia is a non-custodial prime broker for Solana spot swaps and perpetual futures. It queries ${spotCount} independent spot liquidity sources and ${perpsCount} perpetual venues concurrently, ranks offers transparently by net output, and simulates every transaction before you sign.`,
        },
        {
          id: "custody-keys",
          question: "Does Pennysia ever hold my funds or private keys?",
          answer:
            "Never. Your Solana wallet is self-custodial and protected by Privy. Pennysia builds and simulates exact transaction bytes on the server, while your wallet only signs that exact transaction — with zero standing token approvals or custodial balances.",
        },
        {
          id: "why-zero-fee",
          question: "Does Pennysia charge a platform fee?",
          answer:
            "No. Pennysia charges 0% platform markup on both spot swaps and perpetual orders. Any third-party venue or aggregator fee is capped at 1.00%, already deducted inside your quoted output, and itemized before you sign.",
        },
        {
          id: "how-offers-ranked",
          question: "Are rankings ever sponsored or boosted?",
          answer:
            "No. Rankings are never sold or boosted. Spot quotes are sorted strictly by net tokens arriving in your wallet after provider and Solana network fees. If a fee cannot be priced against a fresh market reference, Pennysia switches to gross ranking and labels it explicitly.",
        },
      ],
    },
    {
      id: "getting-started",
      label: "Getting Started",
      subtitle: "Sign in, fund your self-custodial Solana wallet, and explore supported markets.",
      entries: [
        {
          id: "sign-in-setup",
          question: "How do I sign in and create a wallet?",
          answer:
            "You can create a self-custodial Solana wallet in seconds without installing a browser extension.",
          steps: [
            "Open the Sign in menu from the top bar on desktop or the Profile tab on mobile and tablet.",
            "Continue with Email, Google, or Apple to provision your Privy-protected Solana wallet.",
            "Open Portfolio or the account menu to copy your Solana address and fund it with SOL or SPL tokens.",
          ],
        },
        {
          id: "export-key",
          question: "Can I export my private key?",
          answer:
            "Yes. Because your embedded wallet is self-custodial, you can open Privy's isolated key export dialog anytime from the account menu to back up or import your wallet elsewhere.",
        },
        {
          id: "supported-tokens",
          question: "Which Solana tokens can I explore and trade?",
          answer:
            "Pennysia indexes 260+ live Solana ecosystem tokens via CoinGecko alongside 67 verified reviewed tokens. You can filter by category or toggle Verified only on Explore, or paste any valid Solana mint address into Global Search.",
        },
      ],
    },
    {
      id: "swaps",
      label: "Spot Swaps & Routing",
      subtitle: `How Pennysia compares ${spotCount} aggregators, direct AMMs, and RFQ makers on every swap.`,
      entries: [
        {
          id: "how-swap-works",
          question: "How does a spot swap execute on Pennysia?",
          answer:
            "Solana swaps execute in a single atomic transaction without a separate token-approval transaction.",
          steps: [
            "Choose your sell and buy tokens and enter an amount on Swap or any token page.",
            `Pennysia quotes ${spotCount} spot venues concurrently and ranks them by net output to your wallet.`,
            "Our server builds the transaction, allowlist-checks every instruction, appends an on-chain minimum-output guard, and simulates via Solana RPC.",
            "Review the exact simulated output and fees, then sign once to settle on-chain.",
          ],
        },
        {
          id: "slippage-guard",
          question: "How does slippage protection work?",
          answer:
            "Your slippage tolerance sets a hard on-chain minimum output floor. If liquidity moves and fewer tokens would arrive in your wallet than your signed minimum, Solana reverts the entire swap atomically and your tokens never leave your wallet.",
        },
        {
          id: "quote-expiry",
          question: "Why do quotes refresh or expire quickly?",
          answer:
            "Live quotes stay valid only for a short window so you never sign a stale market price. If a quote expires before you confirm, Pennysia refreshes the book and asks you to review the updated output before signing.",
        },
      ],
    },
    {
      id: "perps",
      label: "Perpetual Futures",
      subtitle: `Unified order entry and venue comparison across ${perpsCount} perpetual futures venues.`,
      entries: [
        {
          id: "supported-perps",
          question: "Which perpetual venues are integrated?",
          answer: `Pennysia compares live funding, margin, and execution previews across ${perpsCount} Solana-native and omnichain perpetual venues from a single interface, so you can see every venue's terms side by side before opening a position.`,
        },
        {
          id: "perps-leverage",
          question: "How is maximum leverage determined?",
          answer:
            "Maximum leverage and step increments are determined natively by each perpetual venue for each specific market rather than forced to a single artificial cap. Selecting a venue automatically adjusts the leverage bounds to match that venue's live market limits.",
        },
        {
          id: "perps-execution",
          question: "How are perpetual orders signed?",
          answer:
            "Just like spot swaps, every perpetual order is previewed with venue fees, estimated entry price, and liquidation parameters, then signed directly by your self-custodial wallet.",
        },
      ],
    },
    ...buildTechnicalFaqTopics(),
  ];
}
