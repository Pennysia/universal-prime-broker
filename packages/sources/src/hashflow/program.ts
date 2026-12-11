/**
 * Hashflow's constants (hashflow/NOTES.md): the Taker API v3 base and Solana chain id, the
 * Solana program and its `trade` instruction read from the on-chain Anchor IDL, the PDA seeds
 * checked against a mainnet trade, and our own pacing ceilings (no limit is published).
 */
import { type Address, address } from "@solana/kit";
import { hexBytes } from "../instruction";
import type { PaceLimits } from "../pace";

export const HASHFLOW_BASE_URL = "https://api.hashflow.com";
/** Path prefix of every Taker API v3 endpoint. */
export const TAKER_V3 = "/taker/v3";

/** Hashflow's chain id for Solana mainnet in the Taker API ("1000001 for Solana"). */
export const SOLANA_CHAIN_ID = 1_000_001;
export const SOLANA_CHAIN = Object.freeze({ chainType: "solana", chainId: SOLANA_CHAIN_ID });

/** The Hashflow program on Solana mainnet (taker guide 5b). */
export const HASHFLOW_PROGRAM: Address = address("CRhtqXk98ATqo1R8gLg7qcpEMuvoPzqD5GNicPPqLMD");

/** sha256("global:trade")[0..8], the IDL's `trade`. */
export const TRADE = hexBytes("b2901ad8f1bbce82");

/** `trade` data: discriminator, then the IDL's args in order (145 bytes in all). */
export const TRADE_DATA = {
  txid: 8,
  tokenFromAmount: 40,
  tokenToAmount: 48,
  quoteExpiry: 56,
  signature: 64,
  recoveryId: 128,
  minTokenFromAmount: 129,
  effectiveTokenFromAmount: 137,
  length: 145,
} as const;

/** `trade` accounts by index (IDL order). */
export const TRADE_ACCOUNTS = {
  payer: 0,
  trader: 1,
  tokenFromMint: 2,
  tokenToMint: 3,
  pool: 4,
  tradeReceipt: 5,
  tokenFromTraderAccount: 6,
  tokenFromPoolAccount: 7,
  tokenToTraderAccount: 8,
  tokenToPoolAccount: 9,
  tradeRentPayer: 10,
  systemProgram: 11,
  tokenProgram: 12,
  associatedTokenProgram: 13,
  count: 14,
} as const;

/** PDA seeds the IDL does not state; derived from mainnet trade FVwKJScJ… (2026-12-11). */
export const TRADE_RECEIPT_SEED = "trade_receipt";
export const TRADE_RENT_PAYER_SEED = "trade_rent_payer";

/** Discovery (`/market-makers`, `/price-levels`): "inexpensive", our ceiling 2 req/s. */
export const HASHFLOW_DISCOVERY_PACE: Readonly<PaceLimits> = {
  intervalMs: 500,
  backOffMs: 10_000,
};
/** Signed quotes (`/rfq`): "more expensive"; our ceiling 1 req/s. */
export const HASHFLOW_RFQ_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };

/** How long the market-maker list is reused before it is asked for again. */
export const MARKET_MAKERS_TTL_MS = 60_000;
/** A firm quote with less than this left at build is not handed to the composer. */
export const MIN_FIRM_VALIDITY_MS = 15_000;
