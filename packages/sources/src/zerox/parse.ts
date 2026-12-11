/**
 * 0x `POST /solana/swap-instructions` response parser (zerox/NOTES.md). Amounts in 0x's response
 * are JSON integers (`int64`) that can exceed `2^53 - 1`, so `parseZeroxText` reads them via
 * `@upb/solana/json` (`parseJsonExact`) from JSON source digits without passing through float
 * `Number`. Provider setup, cleanup, compute-budget and foreign-wallet ATA creates are discarded:
 * only the single Settler swap instruction is kept, signed by the taker alone, referencing the
 * taker's writable input and output ATAs. Any `sponsor` or unexpected fee field is refused.
 */
import { type Address, getAddressDecoder } from "@solana/kit";
import { type Raw, raw, U64_MAX } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { AmountUnsafeError, exactInt, type ParseOptions, parseJsonExact } from "@upb/solana/json";
import type { AccountRole, Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import type { ProviderFailure } from "../http-source";
import {
  asAddress,
  asMint,
  asRecord,
  MAX_IX_ACCOUNTS,
  MAX_IX_DATA_BYTES,
  onlyTakerSigns,
  startsWith,
} from "../instruction";
import { venueLabel } from "../labels";
import { MAX_LOOKUP_TABLES, MAX_ROUTE_HOPS, rawOf, routeHash } from "../route";
import { SETTLER_SWAP_TAG, ZEROX_SETTLER_PROGRAM } from "./program";

export const MAX_ZEROX_INSTRUCTIONS = 32;
const PPB_MAX = 1_000_000_000;

/** Fee fields we never request and refuse if a response ever carries a non-zero value. */
const UNEXPECTED_FEE_KEYS = [
  "swap_fee",
  "swap_fee_ppm",
  "swap_fee_recipient",
  "platform_fee",
  "platformFee",
  "fee",
  "fees",
  "trade_surplus_cap_ppm",
  "trade_surplus_recipient",
] as const;

export interface ZeroxBuild {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  routeHash: string;
  swap: Ix;
  lookupTables: Address[];
  zid: string;
}

export type ZeroxParse =
  | { ok: true; build: ZeroxBuild }
  | { ok: false; status: ProviderFailure; reason: string };

const addressDecoder = getAddressDecoder();
const bad = (reason: string): ZeroxParse => ({ ok: false, status: "invalid_response", reason });

function isByte(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255;
}

function decodeByteAddress(value: unknown): Address | null {
  if (!Array.isArray(value) || value.length !== 32 || !value.every(isByte)) return null;
  return addressDecoder.decode(Uint8Array.from(value));
}

function decodeByteData(value: unknown): Uint8Array | null {
  if (!Array.isArray(value) || value.length > MAX_IX_DATA_BYTES || !value.every(isByte)) {
    return null;
  }
  return Uint8Array.from(value);
}

function roleOf(isSigner: boolean, isWritable: boolean): AccountRole {
  if (isSigner) return isWritable ? "ws" : "rs";
  return isWritable ? "w" : "r";
}

/** Decodes one 0x byte-array instruction (`{program_id, accounts, data}`) into `Ix`. */
export function parseZeroxIx(value: unknown): Ix | null {
  const ix = asRecord(value);
  if (ix === null) return null;
  const programAddress = decodeByteAddress(ix["program_id"]);
  const data = decodeByteData(ix["data"]);
  const metas = ix["accounts"];
  if (programAddress === null || data === null || !Array.isArray(metas)) return null;
  if (metas.length > MAX_IX_ACCOUNTS) return null;
  const accounts: Ix["accounts"] = [];
  for (const item of metas) {
    const meta = asRecord(item);
    const pubkey = decodeByteAddress(meta?.["pubkey"]);
    const isSigner = meta?.["is_signer"];
    const isWritable = meta?.["is_writable"];
    if (pubkey === null || typeof isSigner !== "boolean" || typeof isWritable !== "boolean") {
      return null;
    }
    accounts.push({ address: pubkey, role: roleOf(isSigner, isWritable) });
  }
  return { programAddress, accounts, data };
}

function readExactRaw(value: unknown): { ok: true; raw: Raw } | { ok: false; reason: string } {
  let n: bigint | null;
  try {
    n = exactInt(value);
  } catch (error) {
    if (error instanceof AmountUnsafeError) return { ok: false, reason: "amount_unsafe" };
    throw error;
  }
  if (n === null || n < 0n || n > U64_MAX) return { ok: false, reason: "amounts" };
  return { ok: true, raw: raw(n) };
}

function hasUnexpectedFee(body: Record<string, unknown>): boolean {
  for (const key of UNEXPECTED_FEE_KEYS) {
    const v = body[key];
    if (v === undefined || v === null || v === 0 || v === "0" || v === 0n) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    return true;
  }
  return false;
}

function parseTables(value: unknown): Address[] | null {
  if (!Array.isArray(value) || value.length > MAX_LOOKUP_TABLES) return null;
  const out: Address[] = [];
  for (const item of value) {
    const table = asAddress(item);
    if (table === null) return null;
    out.push(table);
  }
  return out;
}

function extractSwap(
  value: unknown,
  accounts: TakerAccounts,
): { ok: true; swap: Ix } | { ok: false; reason: string } {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ZEROX_INSTRUCTIONS) {
    return { ok: false, reason: "instructions" };
  }
  const settlers: Ix[] = [];
  for (const item of value) {
    const ix = parseZeroxIx(item);
    if (ix === null) return { ok: false, reason: "instruction_malformed" };
    if (!onlyTakerSigns(ix, accounts.taker)) return { ok: false, reason: "foreign_signer" };
    if (ix.programAddress === ZEROX_SETTLER_PROGRAM) settlers.push(ix);
  }
  if (settlers.length !== 1) return { ok: false, reason: "swap_instruction_count" };
  const swap = settlers[0];
  if (swap === undefined) return { ok: false, reason: "swap_instruction_count" };
  if (!startsWith(swap.data, SETTLER_SWAP_TAG)) return { ok: false, reason: "swap_discriminator" };
  const takerSigns = swap.accounts.some(
    (a) => a.address === accounts.taker && a.role.endsWith("s"),
  );
  if (!takerSigns || !onlyTakerSigns(swap, accounts.taker)) {
    return { ok: false, reason: "swap_signer" };
  }
  const hasWritable = (target: Address) =>
    swap.accounts.some((a) => a.address === target && a.role.startsWith("w"));
  if (!hasWritable(accounts.source)) return { ok: false, reason: "swap_source" };
  if (!hasWritable(accounts.destination)) return { ok: false, reason: "swap_destination" };
  return { ok: true, swap };
}

function parseHopsBasic(value: unknown): { hops: RouteHop[]; keys: string[] } | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
  const hops: RouteHop[] = [];
  const keys: string[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const pool = asAddress(step?.["dex_address"]);
    const program = asAddress(step?.["dex_program_id"]);
    const inMint = asMint(step?.["token_in"]);
    const outMint = asMint(step?.["token_out"]);
    const amountIn = rawOf(step?.["amount_in"]);
    const amountOut = rawOf(step?.["amount_out"]);
    const label = step?.["dex_label"];
    const ppb = step?.["ppb"];
    if (
      pool === null ||
      program === null ||
      inMint === null ||
      outMint === null ||
      amountIn === null ||
      amountOut === null ||
      typeof label !== "string" ||
      typeof ppb !== "number" ||
      !Number.isInteger(ppb) ||
      ppb < 1 ||
      ppb > PPB_MAX
    ) {
      return null;
    }
    const share = Math.min(10_000, Math.max(1, Math.round(ppb / 100_000)));
    const venue = venueLabel({ program, label, pool });
    hops.push({ venue, inMint, outMint, shareBps: share });
    keys.push(`${pool}:${inMint}:${outMint}:${ppb}`);
  }
  return { hops, keys };
}

/** Validates an already-exact-parsed 0x response object against the request and taker accounts. */
export function parseZeroxResponse(
  json: unknown,
  _request: QuoteRequest,
  accounts: TakerAccounts,
): ZeroxParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["sponsor"] !== undefined && body["sponsor"] !== null) {
    return bad("unexpected_sponsor");
  }
  if (hasUnexpectedFee(body)) return bad("unexpected_fee");
  const zid = body["zid"];
  if (typeof zid !== "string" || zid.length === 0) return bad("zid");

  const outRes = readExactRaw(body["amount_out"]);
  if (!outRes.ok) return bad(outRes.reason);
  const minRes = readExactRaw(body["min_amount_out"]);
  if (!minRes.ok) return bad(minRes.reason);
  const out = outRes.raw;
  const providerMin = minRes.raw;
  if (out === 0n) return { ok: false, status: "no_route", reason: "zero_out" };
  if (providerMin === 0n || providerMin > out) return bad("min_above_out");

  const hops = parseHopsBasic(body["route_plan"]);
  if (hops === null) return bad("route_plan");

  const extracted = extractSwap(body["instructions"], accounts);
  if (!extracted.ok) return bad(extracted.reason);

  const lookupTables = parseTables(body["address_lookup_tables"]);
  if (lookupTables === null) return bad("lookup_tables");

  return {
    ok: true,
    build: {
      out,
      providerMin,
      route: hops.hops,
      routeHash: routeHash("zerox", hops.keys),
      swap: extracted.swap,
      lookupTables,
      zid,
    },
  };
}

/** Parses raw 0x JSON response text with exact bigint source digits (never via Number). */
export function parseZeroxText(
  text: string,
  request: QuoteRequest,
  accounts: TakerAccounts,
  options?: ParseOptions,
): ZeroxParse {
  if (text === "") return bad("invalid_json");
  let parsed: unknown;
  try {
    parsed = parseJsonExact(text, options);
  } catch {
    return bad("invalid_json");
  }
  return parseZeroxResponse(parsed, request, accounts);
}
