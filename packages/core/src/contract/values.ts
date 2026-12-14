/**
 * Wire schemas for the value types several payloads share: token amounts, prices, observed
 * values, fee lines, ids and error codes.
 */
import * as v from "valibot";
import type { Price, TokenAmount, UnixMs } from "../model/amount";
import { ERRORS, type ErrorCode } from "../model/errors";
import type { FeeKind, FeeLine } from "../model/fees";
import type { Observed, SourceId, SourceRef } from "../model/observed";
import type { ProviderId } from "../model/offer";
import type { PlanId } from "../model/report";
import {
  AddressSchema,
  MintSchema,
  PriceE18Schema,
  picklistOf,
  RawSchema,
  text,
  UnixMsSchema,
  type WireSchema,
} from "./primitives";

/** Server-made ids (orders, reports, quotes): base64url, 16..64 characters. */
export const IdSchema: WireSchema<string> = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9_-]{16,64}$/, "not an id"),
);

export const ProviderIdSchema = picklistOf<ProviderId>({
  jupiter: true,
  raptor: true,
  raydium: true,
  zerox: true,
  titan: true,
  okx: true,
  dflow: true,
  bitget: true,
  binance: true,
  hashflow: true,
  liquidmesh: true,
  jupiterz: true,
  oneinch: true,
  delora: true,
  sunrise: true,
  lifi: true,
  relay: true,
  debridge: true,
  rubic: true,
  rango: true,
  rocketx: true,
  raydium_cpmm: true,
  raydium_amm: true,
  raydium_clmm: true,
  orca: true,
  meteora_dlmm: true,
  meteora_damm_v2: true,
  meteora_damm_v1: true,
  meteora_dbc: true,
  pumpswap: true,
  pumpfun: true,
  launchlab: true,
  pancakeswap: true,
  byreal: true,
  saber: true,
  sanctum: true,
  sanctum_infinity: true,
  manifest: true,
  archer: true,
  deriverse: true,
  dooar: true,
  metadao: true,
  omnipair: true,
});

export const SourceIdSchema = picklistOf<SourceId>({
  coingecko: true,
  geckoterminal: true,
  "solana-rpc": true,
  jupiter: true,
  raptor: true,
  raydium: true,
  zerox: true,
  titan: true,
  okx: true,
  dflow: true,
  bitget: true,
  binance: true,
  hashflow: true,
  liquidmesh: true,
  jupiterz: true,
  oneinch: true,
  delora: true,
  sunrise: true,
  lifi: true,
  relay: true,
  debridge: true,
  rubic: true,
  rango: true,
  rocketx: true,
  raydium_cpmm: true,
  raydium_amm: true,
  raydium_clmm: true,
  orca: true,
  meteora_dlmm: true,
  meteora_damm_v2: true,
  meteora_damm_v1: true,
  meteora_dbc: true,
  pumpswap: true,
  pumpfun: true,
  launchlab: true,
  pancakeswap: true,
  byreal: true,
  saber: true,
  sanctum: true,
  sanctum_infinity: true,
  manifest: true,
  archer: true,
  deriverse: true,
  dooar: true,
  metadao: true,
  omnipair: true,
});

export const PlanIdSchema = picklistOf<PlanId>({ keyless: true, demo: true, analyst: true });

export const ErrorCodeSchema: WireSchema<ErrorCode> = v.picklist(
  Object.keys(ERRORS) as ErrorCode[],
);

export const TokenAmountSchema: WireSchema<TokenAmount> = v.object({
  mint: MintSchema,
  raw: RawSchema,
});

export const PriceSchema: WireSchema<Price> = v.object({
  value: PriceE18Schema,
  base: MintSchema,
  quote: v.union([v.literal("usd"), MintSchema]),
});

export const SourceRefSchema: WireSchema<SourceRef> = v.object({
  id: SourceIdSchema,
  endpoint: text(64),
});

export function observed<T>(value: WireSchema<T>): WireSchema<Observed<T>> {
  return v.object({
    value,
    source: SourceRefSchema,
    observedAt: v.nullable(UnixMsSchema),
    fetchedAt: UnixMsSchema,
  });
}

export const ObservedPriceSchema: WireSchema<Observed<Price>> = observed(PriceSchema);

const FeeKindSchema = picklistOf<FeeKind>({
  base: true,
  priority: true,
  tip: true,
  account_rent: true,
  third_party: true,
  platform: true,
});

export const FeeLineSchema: WireSchema<FeeLine> = v.object({
  kind: FeeKindSchema,
  amount: TokenAmountSchema,
  basis: v.picklist(["exact", "estimated", "reported"]),
  payer: v.picklist(["wallet", "other"]),
  recoverable: v.boolean(),
  to: v.nullable(AddressSchema),
  included: v.optional(v.boolean()),
});

export const WindowSchema: WireSchema<{ from: UnixMs; to: UnixMs }> = v.pipe(
  v.object({ from: UnixMsSchema, to: UnixMsSchema }),
  v.check((w) => w.from <= w.to, "window ends before it starts"),
);
