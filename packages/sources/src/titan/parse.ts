/**
 * Titan `GET /api/v1/quote/swap` parser (titan/NOTES.md). Reads u64 amounts as exact bigints
 * from the JSON source text via `@upb/solana/json`, extracts the `"Titan"` route from `quotes`,
 * derives the slippage floor with `floorAfterSlippage` (Titan sends no minimum-out field), and
 * returns the single SwapRouteV3 instruction while discarding allowed setup/cleanup/budget ixs.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { type Raw, raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import {
  AmountUnsafeError,
  exactInt,
  type JsonExact,
  type ParseOptions,
  parseJsonExact,
} from "@upb/solana/json";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asAddress, asMint, asRecord } from "../instruction";
import { venueLabel } from "../labels";
import { MAX_LOOKUP_TABLES, MAX_ROUTE_HOPS, routeHash } from "../route";
import { checkTitanSwap, extractTitanSwap } from "./instruction";

export interface TitanBuild {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  routeHash: string;
  swap: Ix;
  lookupTables: Address[];
  cuHint: number | null;
  expiresAt: UnixMs | null;
}

export type TitanParse =
  | { ok: true; build: TitanBuild }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): TitanParse => ({ ok: false, status: "invalid_response", reason });
const MAX_CU = 1_400_000n;
const PPB_TOTAL = 1_000_000_000;

/** Parses JSON text preserving integers above 2^53 as exact bigints; null on syntax error. */
export function parseTitanJson(text: string, options?: ParseOptions): JsonExact | null {
  if (text === "") return null;
  try {
    return parseJsonExact(text, options);
  } catch {
    return null;
  }
}

export type UintRead =
  | { ok: true; value: bigint }
  | { ok: false; reason: "amounts" | "amount_unsafe" };

export function readExactUint(value: unknown): UintRead {
  try {
    const n = exactInt(value);
    return n === null || n < 0n ? { ok: false, reason: "amounts" } : { ok: true, value: n };
  } catch (error) {
    return error instanceof AmountUnsafeError
      ? { ok: false, reason: "amount_unsafe" }
      : { ok: false, reason: "amounts" };
  }
}

export function readRaw(value: unknown): { ok: true; value: Raw } | { ok: false; reason: string } {
  const n = readExactUint(value);
  if (!n.ok) return n;
  try {
    return { ok: true, value: raw(n.value) };
  } catch {
    return { ok: false, reason: "amounts" };
  }
}

function parseSteps(value: unknown): { hops: RouteHop[]; keys: string[] } | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
  const hops: RouteHop[] = [];
  const keys: string[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const ammKey = asAddress(step?.["ammKey"]);
    const inMint = asMint(step?.["inputMint"]);
    const outMint = asMint(step?.["outputMint"]);
    const label = step?.["label"];
    const alloc = step?.["allocPpb"];
    const inAmt = readRaw(step?.["inAmount"]);
    const outAmt = readRaw(step?.["outAmount"]);
    if (ammKey === null || inMint === null || outMint === null || typeof label !== "string") {
      return null;
    }
    if (!inAmt.ok || !outAmt.ok || inAmt.value <= 0n || outAmt.value <= 0n) return null;
    if (typeof alloc !== "number" || !Number.isInteger(alloc) || alloc < 1 || alloc > PPB_TOTAL) {
      return null;
    }
    const share = Math.min(10_000, Math.max(1, Math.round(alloc / 100_000)));
    const venue = venueLabel({ program: null, label, pool: ammKey });
    hops.push({ venue, inMint, outMint, shareBps: share });
    keys.push(`${ammKey}:${inMint}:${outMint}:${alloc}`);
  }
  return { hops, keys };
}

function parseTables(value: unknown): Address[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_LOOKUP_TABLES) return null;
  const out: Address[] = [];
  for (const item of value) {
    const table = asAddress(item);
    if (table === null) return null;
    out.push(table);
  }
  return out;
}

function parseCuHint(route: Record<string, unknown>): number | null | undefined {
  const field = route["computeUnitsSafe"] ?? route["computeUnits"];
  if (field === undefined || field === null) return null;
  const n = readExactUint(field);
  if (!n.ok || n.value <= 0n) return undefined;
  return Number(n.value > MAX_CU ? MAX_CU : n.value);
}

function parseExpiresAt(value: unknown): UnixMs | null | undefined {
  if (value === undefined || value === null) return null;
  const n = readExactUint(value);
  if (!n.ok || n.value <= 0n || n.value > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return unixMs(Number(n.value));
}

export function parseTitanSwap(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
): TitanParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["swapMode"] !== undefined && body["swapMode"] !== "ExactIn") return bad("swap_mode");
  const topAmount = readRaw(body["amount"]);
  if (!topAmount.ok) return bad(topAmount.reason);
  const quotes = asRecord(body["quotes"]);
  if (quotes === null) return bad("quotes");
  const rawRoute = quotes["Titan"];
  if (rawRoute === undefined || rawRoute === null) {
    return { ok: false, status: "no_route", reason: "no_titan_quote" };
  }
  const route = asRecord(rawRoute);
  if (route === null) return bad("route");
  if (route["transaction"] !== undefined && route["transaction"] !== null) {
    return bad("prebuilt_transaction");
  }
  if (route["platformFee"] !== undefined && route["platformFee"] !== null) {
    return bad("platform_fee");
  }
  const inAmount = readRaw(route["inAmount"]);
  const outAmount = readRaw(route["outAmount"]);
  if (!inAmount.ok) return bad(inAmount.reason);
  if (!outAmount.ok) return bad(outAmount.reason);
  if (inAmount.value !== topAmount.value) return bad("amount_mismatch");
  const providerMin = floorAfterSlippage(outAmount.value, request.slippageBps);
  const echo = checkEcho(request, {
    inMint: body["inputMint"],
    outMint: body["outputMint"],
    amountIn: topAmount.value,
    out: outAmount.value,
    providerMin,
    slippageBps: route["slippageBps"],
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  const steps = parseSteps(route["steps"]);
  if (steps === null) return bad("route_plan");
  const extracted = extractTitanSwap(route["instructions"], accounts);
  if (!extracted.ok) return bad(extracted.reason);
  const refused = checkTitanSwap(extracted.swap, request, accounts);
  if (refused !== null) return bad(refused);
  const lookupTables = parseTables(route["addressLookupTables"]);
  if (lookupTables === null) return bad("lookup_tables");
  const cuHint = parseCuHint(route);
  if (cuHint === undefined) return bad("compute_units");
  const expiresAt = parseExpiresAt(route["expiresAtMs"]);
  if (expiresAt === undefined) return bad("expires_at");
  return {
    ok: true,
    build: {
      out: outAmount.value,
      providerMin,
      route: steps.hops,
      routeHash: routeHash("titan", steps.keys),
      swap: extracted.swap,
      lookupTables,
      cuHint,
      expiresAt,
    },
  };
}

/** Parses raw JSON source text into a TitanBuild without losing precision above 2^53. */
export function parseTitanSwapText(
  text: string,
  request: QuoteRequest,
  accounts: TakerAccounts,
  options?: ParseOptions,
): TitanParse {
  const json = parseTitanJson(text, options);
  return json === null ? bad("invalid_json") : parseTitanSwap(json, request, accounts);
}
