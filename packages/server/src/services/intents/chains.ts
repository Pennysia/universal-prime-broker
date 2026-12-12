/**
 * Supported chain registry and wire types for the Cross-Chain & Solana Intent Routing Engine
 * (`GET /api/v1/intents/chains`, `GET /api/v1/intents/quote`).
 */
import { isAddress, type UnixMs } from "@upb/core/model/amount";

export type IntentChainId =
  | "solana"
  | "ethereum"
  | "arbitrum"
  | "base"
  | "optimism"
  | "polygon"
  | "avalanche"
  | "bsc";

export interface IntentChainConfig {
  readonly id: IntentChainId;
  readonly name: string;
  readonly kind: "solana" | "evm";
  readonly lifi: string;
  readonly relay: number;
  readonly debridge: number;
  readonly mayan: string;
  readonly native?: string;
  readonly usdc: string;
}

export const INTENT_CHAINS: readonly IntentChainConfig[] = Object.freeze([
  {
    id: "solana",
    name: "Solana",
    kind: "solana",
    lifi: "SOL",
    relay: 792703809,
    debridge: 7565164,
    mayan: "solana",
    native: "So11111111111111111111111111111111111111112",
    usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  {
    id: "ethereum",
    name: "Ethereum",
    kind: "evm",
    lifi: "ETH",
    relay: 1,
    debridge: 1,
    mayan: "ethereum",
    usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  },
  {
    id: "arbitrum",
    name: "Arbitrum",
    kind: "evm",
    lifi: "ARB",
    relay: 42161,
    debridge: 42161,
    mayan: "arbitrum",
    usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  },
  {
    id: "base",
    name: "Base",
    kind: "evm",
    lifi: "BAS",
    relay: 8453,
    debridge: 8453,
    mayan: "base",
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  },
  {
    id: "optimism",
    name: "Optimism",
    kind: "evm",
    lifi: "OPT",
    relay: 10,
    debridge: 10,
    mayan: "optimism",
    usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
  },
  {
    id: "polygon",
    name: "Polygon",
    kind: "evm",
    lifi: "POL",
    relay: 137,
    debridge: 137,
    mayan: "polygon",
    usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
  },
  {
    id: "avalanche",
    name: "Avalanche",
    kind: "evm",
    lifi: "AVA",
    relay: 43114,
    debridge: 43114,
    mayan: "avalanche",
    usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
  },
  {
    id: "bsc",
    name: "BNB Chain",
    kind: "evm",
    lifi: "BSC",
    relay: 56,
    debridge: 56,
    mayan: "bsc",
    usdc: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
  },
]);

export const INTENT_SOLVERS = ["mayan", "debridge", "lifi", "relay"] as const;
export type IntentSolverId = (typeof INTENT_SOLVERS)[number];

export interface IntentQuoteRequest {
  readonly fromChain: IntentChainId;
  readonly toChain: IntentChainId;
  readonly fromToken: string;
  readonly toToken: string;
  /** Canonical positive integer raw amount string (bigint-safe). */
  readonly amount: string;
  readonly slippageBps: number;
  readonly wallet: string | null;
}

export interface IntentOffer {
  readonly solver: IntentSolverId;
  readonly routeLabel: string;
  readonly amountOutRaw: string;
  readonly minOutRaw: string | null;
  readonly etaSec: number | null;
  readonly feeUsd: string | null;
  readonly protocol: string;
  readonly observedAt: UnixMs;
}

export type IntentOutcomeStatus = "ok" | "no_route" | "timeout" | "rate_limited" | "unavailable";

export interface IntentOutcome {
  readonly solver: IntentSolverId;
  readonly status: IntentOutcomeStatus;
  readonly ms: number;
}

export interface IntentQuoteBook {
  readonly fromChain: IntentChainId;
  readonly toChain: IntentChainId;
  readonly fromToken: string;
  readonly toToken: string;
  readonly amountInRaw: string;
  readonly slippageBps: number;
  readonly offers: readonly IntentOffer[];
  readonly outcomes: readonly IntentOutcome[];
  readonly observedAt: UnixMs;
}

export const INDICATIVE_SOLANA_WALLET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
export const INDICATIVE_EVM_WALLET = "0x000000000000000000000000000000000000dEaD";

const CHAIN_BY_ID = new Map<string, IntentChainConfig>(INTENT_CHAINS.map((c) => [c.id, c]));
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function findIntentChain(id: string): IntentChainConfig | null {
  return CHAIN_BY_ID.get(id.trim().toLowerCase()) ?? null;
}

export function isValidTokenForChain(chain: IntentChainConfig, token: string): boolean {
  if (chain.kind === "solana") return isAddress(token);
  return EVM_ADDRESS_RE.test(token);
}

export function isValidWalletForChain(chain: IntentChainConfig, addr: string): boolean {
  return isValidTokenForChain(chain, addr);
}
