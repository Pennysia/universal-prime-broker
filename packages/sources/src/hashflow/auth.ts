/**
 * Hashflow Taker API v3 authentication and request builders (hashflow/NOTES.md). Every request
 * carries `Authorization: <key>` and the bound `source` name (query for GET, JSON body for POST).
 * There is no request signing. We never send `feesBps`, `effectiveTrader`, `calldata`,
 * `quoteTokenAmount`, `marketMakers` (on /rfq), `rewardTrader` or the misspelled `quotToken`.
 */
import type { Address } from "@solana/kit";
import type { Mint } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import { SOLANA_CHAIN, SOLANA_CHAIN_ID, TAKER_V3 } from "./program";

export interface HashflowAuth {
  key: Secret;
  source: string;
}

const SOURCE_RE = /^[A-Za-z0-9._-]{1,64}$/;

/** Validates the bound source identifier; throws when blank or malformed. */
export function checkSource(source: string): string {
  const trimmed = source.trim();
  if (!SOURCE_RE.test(trimmed)) {
    throw new RangeError("hashflow: source must be 1..64 of [A-Za-z0-9._-]");
  }
  return trimmed;
}

/** Builds the Authorization header from the secret; fails closed on an empty key. */
export function authHeaders(key: Secret): Readonly<Record<string, string>> {
  const value = key.reveal().trim();
  if (value === "") throw new RangeError("hashflow: api key must not be empty");
  return Object.freeze({ Authorization: value });
}

export function marketMakersUrl(base: string, source: string): URL {
  const url = new URL(`${TAKER_V3}/market-makers`, base);
  url.search = new URLSearchParams({
    source: checkSource(source),
    baseChainType: SOLANA_CHAIN.chainType,
    baseChainId: String(SOLANA_CHAIN_ID),
  }).toString();
  return url;
}

export function priceLevelsUrl(
  base: string,
  source: string,
  makers: readonly string[],
  baseToken: Mint,
): URL {
  if (makers.length === 0) throw new RangeError("hashflow: at least one market maker is required");
  const url = new URL(`${TAKER_V3}/price-levels`, base);
  const params = new URLSearchParams({
    source: checkSource(source),
    baseChainType: SOLANA_CHAIN.chainType,
    baseChainId: String(SOLANA_CHAIN_ID),
    baseToken,
  });
  for (const maker of makers) params.append("marketMakers[]", maker);
  url.search = params.toString();
  return url;
}

export function rfqUrl(base: string): URL {
  return new URL(`${TAKER_V3}/rfq`, base);
}

export interface HashflowRfqRequestBody {
  readonly source: string;
  readonly baseChain: typeof SOLANA_CHAIN;
  readonly quoteChain: typeof SOLANA_CHAIN;
  readonly rfqs: readonly [
    {
      readonly baseToken: Mint;
      readonly quoteToken: Mint;
      readonly baseTokenAmount: string;
      readonly trader: Address;
    },
  ];
}

export function rfqBody(
  source: string,
  request: QuoteRequest,
  taker: Address,
): HashflowRfqRequestBody {
  return {
    source: checkSource(source),
    baseChain: SOLANA_CHAIN,
    quoteChain: SOLANA_CHAIN,
    rfqs: [
      {
        baseToken: request.sell,
        quoteToken: request.buy,
        baseTokenAmount: request.amount.toString(),
        trader: taker,
      },
    ],
  };
}
