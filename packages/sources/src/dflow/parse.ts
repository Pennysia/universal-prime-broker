/**
 * DFlow `GET /quote` and `POST /swap-instructions` parsers (dflow/NOTES.md). Token amounts are
 * read as exact bigints from canonical decimal strings (never through Number), and raw JSON
 * text is parsed with `parseJsonExact`. Setup, cleanup and compute-budget instructions are
 * screened for extra signers or fee/sponsor instructions and then discarded: only the single
 * allowlisted `swap` / `swap2` instruction reaches the composer.
 */
import type { Address } from "@solana/kit";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { isUnsafeInteger, parseJsonExact } from "@upb/solana/json";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import {
  asAddress,
  asMint,
  asRecord,
  onlyTakerSigns,
  parseIx,
  readU16,
  readU64,
  startsWith,
} from "../instruction";
import { venueLabel } from "../labels";
import { finiteOrNull, MAX_LOOKUP_TABLES, MAX_ROUTE_HOPS, rawOf, routeHash } from "../route";
import {
  DFLOW_EVENT_AUTHORITY,
  DFLOW_FORBIDDEN_AUX_DISCS,
  DFLOW_PROGRAM,
  DFLOW_SWAP,
  DFLOW_SWAP_ACCOUNTS,
  DFLOW_SWAP2,
  SWAP_DATA,
  SWAP2_DATA,
} from "./program";

const MAX_AUX_INSTRUCTIONS = 32;

export interface DflowQuote {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  /** DFlow's own price impact in percent (wire value is a fraction: "0.01" = 1%). */
  providerImpactPct: number | null;
  routeHash: string;
  /** The exact quote object as received, sent back verbatim to POST /swap-instructions. */
  quoteResponse: Record<string, unknown>;
}

export interface DflowSwapInstructions {
  swap: Ix;
  lookupTables: Address[];
}

type BadParse = { ok: false; status: ProviderFailure; reason: string };
export type DflowQuoteParse = { ok: true; quote: DflowQuote } | BadParse;
export type DflowInstructionsParse = { ok: true; instructions: DflowSwapInstructions } | BadParse;

const bad = (reason: string): BadParse => ({ ok: false, status: "invalid_response", reason });

function readU32(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 4 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

function hasUnsafeInt(value: unknown, depth = 0): boolean {
  if (depth > 32) return true;
  if (isUnsafeInteger(value)) return true;
  if (Array.isArray(value)) return value.some((item) => hasUnsafeInt(item, depth + 1));
  if (typeof value === "object" && value !== null) {
    return Object.values(value).some((item) => hasUnsafeInt(item, depth + 1));
  }
  return false;
}

function isZeroFee(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  const fee = asRecord(value);
  return fee !== null && fee["feeBps"] === 0 && rawOf(fee["amount"]) === 0n;
}

function isDecimals(n: unknown): boolean {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 18;
}

function parseJsonSafe(text: string): { ok: true; json: unknown } | { ok: false } {
  try {
    return { ok: true, json: parseJsonExact(text) };
  } catch {
    return { ok: false };
  }
}

const FIXED_ACCOUNTS: readonly [number, Address][] = [
  [DFLOW_SWAP_ACCOUNTS.tokenProgram, TOKEN_PROGRAM],
  [DFLOW_SWAP_ACCOUNTS.associatedTokenProgram, ATA_PROGRAM],
  [DFLOW_SWAP_ACCOUNTS.systemProgram, SYSTEM_PROGRAM],
  [DFLOW_SWAP_ACCOUNTS.eventAuthority, DFLOW_EVENT_AUTHORITY],
  [DFLOW_SWAP_ACCOUNTS.program, DFLOW_PROGRAM],
];

function parseBasicHops(value: unknown): { hops: RouteHop[]; keys: string[] } | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
  const hops: RouteHop[] = [];
  const keys: string[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const venueRaw = step?.["venue"];
    const marketKey = step?.["marketKey"];
    const inMint = asMint(step?.["inputMint"]);
    const outMint = asMint(step?.["outputMint"]);
    const inAmt = rawOf(step?.["inAmount"]);
    const outAmt = rawOf(step?.["outAmount"]);
    if (typeof venueRaw !== "string" || venueRaw.trim() === "") return null;
    if (typeof marketKey !== "string" || marketKey.trim() === "" || marketKey.length > 64) {
      return null;
    }
    if (inMint === null || outMint === null || inAmt === null || outAmt === null) return null;
    if (inAmt <= 0n || outAmt <= 0n) return null;
    if (!isDecimals(step?.["inputMintDecimals"]) || !isDecimals(step?.["outputMintDecimals"])) {
      return null;
    }
    const pool = asAddress(marketKey) ?? DFLOW_PROGRAM;
    hops.push({
      venue: venueLabel({ program: null, label: venueRaw, pool }),
      inMint,
      outMint,
      shareBps: 10_000,
    });
    keys.push(`${marketKey}:${inMint}:${outMint}:${inAmt}:${outAmt}`);
  }
  return { hops, keys };
}

/** Parses a `GET /quote` JSON payload against `request`. */
export function parseDflowQuote(json: unknown, request: QuoteRequest): DflowQuoteParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (hasUnsafeInt(body)) return bad("amount_unsafe");
  if (body["forJitoBundle"] === true) return bad("for_jito_bundle");
  if (!isZeroFee(body["platformFee"])) return bad("platform_fee");
  const transferFee = body["outTransferFee"];
  if (transferFee !== undefined && transferFee !== null && rawOf(transferFee) !== 0n) {
    return bad("transfer_fee");
  }
  const out = rawOf(body["outAmount"]);
  const threshold = rawOf(body["otherAmountThreshold"]);
  const minOut = rawOf(body["minOutAmount"]);
  if (out === null || threshold === null || minOut === null) return bad("amounts");
  if (minOut !== threshold) return bad("min_out_mismatch");
  const echo = checkEcho(request, {
    inMint: body["inputMint"],
    outMint: body["outputMint"],
    amountIn: body["inAmount"],
    out,
    providerMin: threshold,
    slippageBps: body["slippageBps"],
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  const parsedHops = parseBasicHops(body["routePlan"]);
  if (parsedHops === null) return bad("route_plan");
  const impact = finiteOrNull(body["priceImpactPct"]);
  return {
    ok: true,
    quote: {
      out,
      providerMin: threshold,
      route: parsedHops.hops,
      providerImpactPct: impact === null ? null : impact * 100,
      routeHash: routeHash("dflow", parsedHops.keys),
      quoteResponse: body,
    },
  };
}

/** Parses raw `GET /quote` JSON source text using `parseJsonExact`. */
export function parseDflowQuoteText(text: string, request: QuoteRequest): DflowQuoteParse {
  const parsed = parseJsonSafe(text);
  return parsed.ok ? parseDflowQuote(parsed.json, request) : bad("invalid_json");
}

function checkAuxInstructions(value: unknown, taker: Address): string | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_AUX_INSTRUCTIONS) return "aux_instructions";
  for (const item of value) {
    const ix = parseIx(item);
    if (ix === null) return "aux_instruction_malformed";
    if (!onlyTakerSigns(ix, taker)) return "aux_signer";
    if (ix.programAddress === DFLOW_PROGRAM) {
      if (startsWith(ix.data, DFLOW_SWAP) || startsWith(ix.data, DFLOW_SWAP2)) {
        return "multiple_swaps";
      }
      if (DFLOW_FORBIDDEN_AUX_DISCS.some((disc) => startsWith(ix.data, disc))) {
        return "aux_fee_or_sponsor";
      }
    }
  }
  return null;
}

function checkSwapData(data: Uint8Array, request: QuoteRequest, out: Raw): string | null {
  const isV2 = startsWith(data, DFLOW_SWAP2);
  if (!isV2 && !startsWith(data, DFLOW_SWAP)) return "swap_instruction";
  const spec = isV2 ? SWAP2_DATA : SWAP_DATA;
  if (data.length < spec.minLength) return "swap_data";
  const len = readU32(data, spec.actionsLenOffset);
  if (len === null || len < 1) return "swap_actions";
  if (readU64(data, data.length - spec.tailQuotedOut) !== out) return "swap_out";
  if (readU16(data, data.length - spec.tailSlippageBps) !== request.slippageBps) {
    return "swap_slippage";
  }
  if (readU16(data, data.length - spec.tailPlatformFeeBps) !== 0) return "platform_fee";
  if (isV2 && data[data.length - SWAP2_DATA.tailPositiveSlippagePct] !== 0) {
    return "positive_slippage_fee";
  }
  return null;
}

function checkSwapInstruction(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
  out: Raw,
): string | null {
  if (swap.programAddress !== DFLOW_PROGRAM) return "swap_program";
  const dataErr = checkSwapData(swap.data, request, out);
  if (dataErr !== null) return dataErr;
  if (swap.accounts.length < DFLOW_SWAP_ACCOUNTS.minLength) return "swap_accounts";
  if (FIXED_ACCOUNTS.some(([i, expected]) => swap.accounts[i]?.address !== expected)) {
    return "swap_accounts";
  }
  const auth = swap.accounts[DFLOW_SWAP_ACCOUNTS.userTokenAuthority];
  if (auth?.address !== accounts.taker || !auth.role.endsWith("s")) return "swap_signer";
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  const remaining = swap.accounts.slice(DFLOW_SWAP_ACCOUNTS.minLength);
  const writable = (addr: Address) =>
    remaining.some((a) => a.address === addr && (a.role === "w" || a.role === "ws"));
  if (!writable(accounts.source)) return "swap_source";
  if (!writable(accounts.destination)) return "swap_destination";
  return null;
}

function parseLookupTables(value: unknown): Address[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const seen = new Set<Address>();
  for (const item of value) {
    const addr = asAddress(item);
    if (addr === null) return null;
    seen.add(addr);
  }
  return seen.size <= MAX_LOOKUP_TABLES ? [...seen] : null;
}

/** Parses a `POST /swap-instructions` JSON payload against `request`, `accounts`, and `quote`. */
export function parseDflowSwapInstructions(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
  quote: DflowQuote,
): DflowInstructionsParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (hasUnsafeInt(body)) return bad("amount_unsafe");
  if (body["transactionVersion"] !== "v0") return bad("transaction_version");
  const other = body["otherInstructions"];
  if (other !== undefined && other !== null && (!Array.isArray(other) || other.length > 0)) {
    return bad("other_instructions");
  }
  for (const field of ["computeBudgetInstructions", "setupInstructions", "cleanupInstructions"]) {
    const auxErr = checkAuxInstructions(body[field], accounts.taker);
    if (auxErr !== null) return bad(auxErr);
  }
  const swap = parseIx(body["swapInstruction"]);
  if (swap === null) return bad("swap_instruction");
  const swapErr = checkSwapInstruction(swap, request, accounts, quote.out);
  if (swapErr !== null) return bad(swapErr);
  const lookupTables = parseLookupTables(body["addressLookupTableAddresses"]);
  if (lookupTables === null) return bad("lookup_tables");
  return { ok: true, instructions: { swap, lookupTables } };
}

/** Parses raw `POST /swap-instructions` JSON source text using `parseJsonExact`. */
export function parseDflowSwapInstructionsText(
  text: string,
  request: QuoteRequest,
  accounts: TakerAccounts,
  quote: DflowQuote,
): DflowInstructionsParse {
  const parsed = parseJsonSafe(text);
  return parsed.ok
    ? parseDflowSwapInstructions(parsed.json, request, accounts, quote)
    : bad("invalid_json");
}
