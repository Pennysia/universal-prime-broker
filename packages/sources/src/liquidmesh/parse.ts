/**
 * LiquidMesh response parsing for `GET /v1/sol/quote` and `POST /v1/sol/swap`:
 * - Reads u64 amounts as exact `bigint` from JSON source text (`parseJsonExact` + `parseExactRaw`),
 *   never through lossy `Number`.
 * - Unpacks Solana v0 and V1 (SIMD-0385) transactions via `unpack.ts` to extract exactly one
 *   `HuTkmnrv...` `swap` instruction signed solely by the taker.
 * - Refuses platform fees, commission/positive-slippage recipients, fee sponsors, non-taker
 *   signers, unknown instructions, and multi-swap transactions.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { type Raw, raw, U64_MAX } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { AmountUnsafeError, exactInt } from "@upb/solana/json";
import type { Ix, Rpc } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { asAddress, asMint, asRecord, decodeBase64 } from "../instruction";
import { venueLabel } from "../labels";
import { MAX_ROUTE_HOPS, rawOf, routeHash } from "../route";
import { LIQUIDMESH_DEX_PROGRAMS, MAX_EXTRA_INFO_BYTES, MAX_V1_TRANSACTION_BYTES } from "./program";
import { unpackLiquidMeshTransaction } from "./unpack";

export interface LiquidMeshSwapInfoDex {
  readonly dex: string;
  readonly poolAddress: string;
  readonly weight: number;
  readonly extraInfo?: string;
  readonly reverse?: boolean;
}

export interface LiquidMeshSwapInfoSubRouter {
  readonly fromToken: string;
  readonly toToken: string;
  readonly dexes: readonly LiquidMeshSwapInfoDex[];
}

export interface LiquidMeshSwapInfoPlan {
  readonly amount: string;
  readonly router: string;
  readonly subRouters: readonly LiquidMeshSwapInfoSubRouter[];
}

/** Sanitized `swapInfo` sent back to `POST /v1/sol/swap` (only documented validated fields). */
export interface LiquidMeshSwapInfo {
  readonly inputToken: string;
  readonly inputAmount: string;
  readonly outputToken: string;
  readonly outputAmount: string;
  readonly routePlans: readonly LiquidMeshSwapInfoPlan[];
}

export interface LiquidMeshQuote {
  readonly out: Raw;
  readonly providerMin: Raw;
  readonly route: RouteHop[];
  readonly providerImpactPct: null;
  readonly routeHash: string;
  readonly swapInfo: LiquidMeshSwapInfo;
}

export type LiquidMeshQuoteParse =
  | { ok: true; quote: LiquidMeshQuote }
  | { ok: false; status: ProviderFailure; reason: string };

export interface LiquidMeshSwapParts {
  readonly swap: Ix;
  readonly lookupTables: Address[];
  readonly quotedOut: Raw;
  readonly providerMin: Raw;
  readonly cuHint: null;
}

export type LiquidMeshSwapParse =
  | { ok: true; parts: LiquidMeshSwapParts }
  | { ok: false; status: ProviderFailure; reason: string };

const badQuote = (reason: string): LiquidMeshQuoteParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

const badSwap = (reason: string): LiquidMeshSwapParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

const VENUE_TEXT = /^[A-Za-z0-9 ._()+-]{1,48}$/;

/** Reads a non-negative u64 from a canonical decimal string or exact bigint/safe-int JSON token. */
export function parseExactRaw(value: unknown): Raw | null {
  const fromStr = rawOf(value);
  if (fromStr !== null) return fromStr;
  let n: bigint | null;
  try {
    n = exactInt(value);
  } catch (err) {
    if (err instanceof AmountUnsafeError) return null;
    throw err;
  }
  if (n === null || n < 0n || n > U64_MAX) return null;
  return raw(n);
}

/** True when any unexpected non-zero commission, platform fee, or positive-slippage field is set. */
export function hasFeeFields(record: Record<string, unknown>): boolean {
  for (const field of [
    "commission",
    "commissionRate",
    "commissionAmount",
    "commissionRecipient",
    "platformFee",
    "platformFeeBps",
    "feeBps",
    "posSlippage",
  ]) {
    const v = record[field];
    if (v !== undefined && v !== null && v !== 0 && v !== "0" && v !== false) return true;
  }
  return false;
}

function parseDexes(
  rawDexes: unknown,
  planAmount: Raw,
  totalIn: Raw,
  from: ReturnType<typeof asMint>,
  to: ReturnType<typeof asMint>,
  hops: RouteHop[],
  keys: string[],
): LiquidMeshSwapInfoDex[] | null {
  if (!Array.isArray(rawDexes) || rawDexes.length === 0 || from === null || to === null) {
    return null;
  }
  const clean: LiquidMeshSwapInfoDex[] = [];
  for (const item of rawDexes) {
    const d = asRecord(item);
    const dexName = d?.["dex"];
    const pool = asAddress(d?.["poolAddress"]);
    const weight = d?.["weight"];
    const extraInfo = d?.["extraInfo"];
    const reverse = d?.["reverse"];
    if (
      typeof dexName !== "string" ||
      !VENUE_TEXT.test(dexName) ||
      pool === null ||
      typeof weight !== "number" ||
      !Number.isInteger(weight) ||
      weight < 1 ||
      weight > 100
    ) {
      return null;
    }
    if (
      extraInfo !== undefined &&
      (typeof extraInfo !== "string" || extraInfo.length > MAX_EXTRA_INFO_BYTES)
    ) {
      return null;
    }
    if (reverse !== undefined && typeof reverse !== "boolean") return null;
    const shareBps = Number((planAmount * BigInt(weight) * 100n) / totalIn);
    const venue = venueLabel({
      program: LIQUIDMESH_DEX_PROGRAMS.get(dexName) ?? null,
      label: dexName,
      pool,
    });
    hops.push({ venue, inMint: from, outMint: to, shareBps });
    keys.push(`${dexName}:${pool}:${from}:${to}:${weight}:${planAmount.toString()}`);
    if (hops.length > MAX_ROUTE_HOPS) return null;
    clean.push({
      dex: dexName,
      poolAddress: pool,
      weight,
      ...(extraInfo !== undefined ? { extraInfo } : {}),
      ...(reverse !== undefined ? { reverse } : {}),
    });
  }
  return clean;
}

function extractPlans(
  value: unknown,
  request: QuoteRequest,
): { hops: RouteHop[]; keys: string[]; plans: LiquidMeshSwapInfoPlan[] } | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const hops: RouteHop[] = [];
  const keys: string[] = [];
  const plans: LiquidMeshSwapInfoPlan[] = [];
  for (const item of value) {
    const plan = asRecord(item);
    const amount = parseExactRaw(plan?.["amount"]);
    const steps = plan?.["subRouters"];
    if (
      plan === null ||
      amount === null ||
      amount === 0n ||
      !Array.isArray(steps) ||
      steps.length === 0
    ) {
      return null;
    }
    const cleanSteps: LiquidMeshSwapInfoSubRouter[] = [];
    for (const rawStep of steps) {
      const step = asRecord(rawStep);
      const from = asMint(step?.["fromToken"]);
      const to = asMint(step?.["toToken"]);
      const dexes = parseDexes(step?.["dexes"], amount, request.amount, from, to, hops, keys);
      if (from === null || to === null || dexes === null) return null;
      cleanSteps.push({ fromToken: from, toToken: to, dexes });
    }
    const routerText = plan["router"];
    const router =
      typeof routerText === "string" && routerText.length > 0 && routerText.length <= 100
        ? routerText
        : `${request.sell} - ${request.buy}`;
    plans.push({ amount: amount.toString(), router, subRouters: cleanSteps });
  }
  return { hops, keys, plans };
}

/** Parses a `GET /v1/sol/quote` HTTP 200 JSON response (parsed via `parseJsonExact`). */
export function parseLiquidMeshQuote(json: unknown, request: QuoteRequest): LiquidMeshQuoteParse {
  const envelope = asRecord(json);
  if (envelope === null) return badQuote("not_an_object");
  if (envelope["code"] !== 0) return badQuote("nonzero_code");
  const data = asRecord(envelope["data"]);
  if (data === null) return badQuote("missing_data");
  if (hasFeeFields(data)) return badQuote("platform_fee");
  const inMint = asMint(data["inputToken"]);
  const outMint = asMint(data["outputToken"]);
  const amountIn = parseExactRaw(data["inputAmount"]);
  const out = parseExactRaw(data["outputAmount"]);
  if (inMint === null || outMint === null || amountIn === null || out === null) {
    return badQuote("amounts");
  }
  if (out === 0n) return { ok: false, status: "no_route", reason: "zero_out" };
  const floor = floorAfterSlippage(out, request.slippageBps);
  if (floor <= 0n) return { ok: false, status: "no_route", reason: "zero_floor" };
  const extracted = extractPlans(data["routePlans"], request);
  if (extracted === null) return badQuote("route_plans");
  return {
    ok: true,
    quote: {
      out,
      providerMin: floor,
      route: extracted.hops,
      providerImpactPct: null,
      routeHash: routeHash("liquidmesh", extracted.keys),
      swapInfo: {
        inputToken: inMint,
        inputAmount: amountIn.toString(),
        outputToken: outMint,
        outputAmount: out.toString(),
        routePlans: extracted.plans,
      },
    },
  };
}

/** Parses `POST /v1/sol/swap` and unpacks the single LiquidMesh router swap instruction. */
export async function decomposeLiquidMeshSwap(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
  quotedOut: Raw,
  reads: Pick<Rpc, "getMultipleAccounts">,
): Promise<LiquidMeshSwapParse> {
  const envelope = asRecord(json);
  if (envelope === null) return badSwap("not_an_object");
  if (envelope["code"] !== 0) return badSwap("nonzero_code");
  const data = asRecord(envelope["data"]);
  if (data === null) return badSwap("missing_data");
  if (hasFeeFields(data)) return badSwap("platform_fee");
  const bytes = decodeBase64(data["swapTransaction"], MAX_V1_TRANSACTION_BYTES);
  if (bytes === null) return badSwap("swap_transaction");
  const unpacked = await unpackLiquidMeshTransaction(bytes, request, accounts, reads);
  if (!unpacked.ok) return unpacked;
  return {
    ok: true,
    parts: {
      swap: unpacked.unpacked.swap,
      lookupTables: unpacked.unpacked.lookupTables,
      quotedOut,
      providerMin: unpacked.unpacked.minReturn,
      cuHint: null,
    },
  };
}
