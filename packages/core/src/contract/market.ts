/**
 * Market snapshot wire schemas (GET /api/v1/market): reviewed-token market stats and 7d
 * sparklines from CoinGecko's /coins/markets. Missing fields are always null, never 0.
 */
import * as v from "valibot";
import type { Mint, UnixMs } from "../model/amount";
import { MintSchema, UnixMsSchema, type WireSchema } from "./primitives";

export interface TokenMarket {
  mint: Mint;
  priceUsd: number | null;
  change1hPct: number | null;
  change24hPct: number | null;
  change7dPct: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  holders?: number | null | undefined;
  liquidityUsd?: number | null | undefined;
  buySharePct?: number | null | undefined;
  buyVolume24hUsd?: number | null | undefined;
  sellVolume24hUsd?: number | null | undefined;
  volumeChange24hPct?: number | null | undefined;
  sparkline7d: number[] | null;
  observedAt: UnixMs | null;
}

export interface MarketSnapshot {
  tokens: TokenMarket[];
  fetchedAt: UnixMs;
  source: "coingecko" | null;
}

const FiniteNumberSchema = v.pipe(v.number(), v.finite());
const NullableFiniteSchema = v.nullable(FiniteNumberSchema);

export const TokenMarketSchema: WireSchema<TokenMarket> = v.object({
  mint: MintSchema,
  priceUsd: NullableFiniteSchema,
  change1hPct: NullableFiniteSchema,
  change24hPct: NullableFiniteSchema,
  change7dPct: NullableFiniteSchema,
  marketCapUsd: NullableFiniteSchema,
  volume24hUsd: NullableFiniteSchema,
  high24hUsd: NullableFiniteSchema,
  low24hUsd: NullableFiniteSchema,
  holders: v.optional(NullableFiniteSchema),
  liquidityUsd: v.optional(NullableFiniteSchema),
  buySharePct: v.optional(NullableFiniteSchema),
  buyVolume24hUsd: v.optional(NullableFiniteSchema),
  sellVolume24hUsd: v.optional(NullableFiniteSchema),
  volumeChange24hPct: v.optional(NullableFiniteSchema),
  sparkline7d: v.nullable(v.pipe(v.array(FiniteNumberSchema), v.maxLength(500))),
  observedAt: v.nullable(UnixMsSchema),
});

export const MarketSnapshotSchema: WireSchema<MarketSnapshot> = v.object({
  tokens: v.pipe(
    v.array(TokenMarketSchema),
    v.maxLength(500),
    v.check((list) => new Set(list.map((t) => t.mint)).size === list.length, "duplicate mint"),
  ),
  fetchedAt: UnixMsSchema,
  source: v.nullable(v.literal("coingecko")),
});
