/**
 * The token list wire schema (GET /api/v1/tokens) and the per-token schema the reviewed list
 * is loaded through.
 */
import * as v from "valibot";
import type { TokenInfo } from "../model/amount";
import {
  AddressSchema,
  DecimalsSchema,
  HttpsUrlSchema,
  MintSchema,
  type WireSchema,
} from "./primitives";

export interface TokenList {
  tokens: TokenInfo[];
}

export const TokenProgramSchema = v.picklist(["spl-token", "token-2022"]);

/** CoinGecko API ids are lowercase words joined by hyphens. */
const CoingeckoIdSchema = v.pipe(v.string(), v.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), v.maxLength(100));

export const TokenInfoSchema: WireSchema<TokenInfo> = v.object({
  mint: MintSchema,
  symbol: v.pipe(v.string(), v.minLength(1), v.maxLength(16)),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  decimals: DecimalsSchema,
  program: TokenProgramSchema,
  coingeckoId: v.nullable(CoingeckoIdSchema),
  logoUrl: v.nullable(HttpsUrlSchema),
  referencePool: v.nullable(AddressSchema),
});

/** A list of tokens with no mint twice. */
export const TokenInfoListSchema: WireSchema<TokenInfo[]> = v.pipe(
  v.array(TokenInfoSchema),
  v.maxLength(500),
  v.check((list) => new Set(list.map((t) => t.mint)).size === list.length, "duplicate mint"),
);

export const TokenListSchema: WireSchema<TokenList> = v.object({ tokens: TokenInfoListSchema });
