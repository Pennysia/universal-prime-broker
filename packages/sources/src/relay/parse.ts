/**
 * Strict fail-closed parser and instruction isolator for Relay `POST /quote` responses
 * (relay/NOTES.md). Supports raw hex, `0x`-hex, and base64 instruction data plus base64 v0
 * transaction fallback; rejects foreign signers, platform fees, approvals, and unknown programs.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { withinProtocolFeeCap } from "@upb/core/fees";
import { type Mint, type Raw, raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { WSOL_MINT } from "@upb/solana/constants";
import type { AccountRole, Ix } from "@upb/solana/types";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import {
  asAddress,
  asRecord,
  decodeBase64,
  MAX_IX_ACCOUNTS,
  MAX_IX_DATA_BYTES,
} from "../instruction";
import { MAX_LOOKUP_TABLES, rawOf, routeHash } from "../route";
import { decodeHexBytes } from "../v0-extract";

export const RELAY_BASE_URL = "https://api.relay.link";
export const RELAY_SOLANA_CHAIN_ID = 792703809;
export const RELAY_NATIVE_SOL = "11111111111111111111111111111111";
export const RELAY_INDICATIVE_USER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
export const RELAY_MAX_INSTRUCTIONS = 16;
export const RELAY_MAX_TTL_MS = 30_000;

const PRINTABLE_ID = /^[!-~]{1,256}$/;
const EVEN_HEX = /^(?:[0-9a-fA-F]{2})+$/;

export interface RelayQuote {
  readonly requestId: string;
  readonly out: Raw;
  readonly providerMin: Raw | null;
  readonly effectiveMin: Raw;
  readonly relayerServiceFee: Raw | null;
  readonly operation: string;
  readonly instructions: readonly Ix[] | null;
  readonly txBase64: string | null;
  readonly lookupTables: Address[];
  readonly route: RouteHop[];
  readonly routeHash: string;
  readonly expiresAt: UnixMs | null;
}

export type RelayParse =
  | { readonly ok: true; readonly quote: RelayQuote }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): RelayParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function normalizeToken(value: unknown, expected: Mint): unknown {
  if (typeof value !== "string") return value;
  if (expected === WSOL_MINT && value === RELAY_NATIVE_SOL) return WSOL_MINT;
  return value;
}

function accountRole(isSigner: boolean, isWritable: boolean): AccountRole {
  if (isSigner) return isWritable ? "ws" : "rs";
  return isWritable ? "w" : "r";
}

/** Decodes Relay instruction data supporting `0x`-hex, raw hex (live format), and base64. */
export function parseRelayIxData(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (value.startsWith("0x") || value.startsWith("0X")) {
    return decodeHexBytes(value, MAX_IX_DATA_BYTES);
  }
  if (EVEN_HEX.test(value)) {
    return decodeHexBytes(value, MAX_IX_DATA_BYTES);
  }
  return decodeBase64(value, MAX_IX_DATA_BYTES);
}

/** Parses one Relay `{ programId, keys: [{ pubkey, isSigner, isWritable }], data }` item. */
export function parseRelayIx(value: unknown): Ix | null {
  const rec = asRecord(value);
  if (rec === null) return null;
  const programAddress = asAddress(rec["programId"]);
  const data = parseRelayIxData(rec["data"]);
  const rawKeys = rec["keys"];
  if (programAddress === null || data === null || !Array.isArray(rawKeys)) return null;
  if (rawKeys.length > MAX_IX_ACCOUNTS) return null;
  const accounts: Ix["accounts"] = [];
  for (const item of rawKeys) {
    const meta = asRecord(item);
    const pubkey = asAddress(meta?.["pubkey"]);
    const isSigner = meta?.["isSigner"];
    const isWritable = meta?.["isWritable"];
    if (pubkey === null || typeof isSigner !== "boolean" || typeof isWritable !== "boolean") {
      return null;
    }
    accounts.push({ address: pubkey, role: accountRole(isSigner, isWritable) });
  }
  return { programAddress, accounts, data };
}

function parseStepData(steps: unknown):
  | {
      ok: true;
      stepRequestId: string | null;
      instructions: Ix[] | null;
      txBase64: string | null;
      lookupTables: Address[];
    }
  | { ok: false; reason: string } {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { ok: true, stepRequestId: null, instructions: null, txBase64: null, lookupTables: [] };
  }
  const step0 = asRecord(steps[0]);
  const stepRequestId =
    typeof step0?.["requestId"] === "string" && PRINTABLE_ID.test(step0["requestId"])
      ? step0["requestId"]
      : null;
  const items = step0?.["items"];
  const item0 = Array.isArray(items) ? asRecord(items[0]) : null;
  const data = asRecord(item0?.["data"]);
  if (data === null) {
    return { ok: true, stepRequestId, instructions: null, txBase64: null, lookupTables: [] };
  }

  let instructions: Ix[] | null = null;
  if (data["instructions"] !== undefined && data["instructions"] !== null) {
    const rawIxs = data["instructions"];
    if (!Array.isArray(rawIxs) || rawIxs.length > RELAY_MAX_INSTRUCTIONS) {
      return { ok: false, reason: "instructions_array" };
    }
    instructions = [];
    for (const item of rawIxs) {
      const ix = parseRelayIx(item);
      if (ix === null) return { ok: false, reason: "instruction_malformed" };
      instructions.push(ix);
    }
  }

  let txBase64: string | null = null;
  if (data["transaction"] !== undefined && data["transaction"] !== null) {
    if (typeof data["transaction"] !== "string" || data["transaction"] === "") {
      return { ok: false, reason: "transaction_field" };
    }
    txBase64 = data["transaction"];
  }

  const lookupTables: Address[] = [];
  if (
    data["addressLookupTableAddresses"] !== undefined &&
    data["addressLookupTableAddresses"] !== null
  ) {
    const rawAlts = data["addressLookupTableAddresses"];
    if (!Array.isArray(rawAlts) || rawAlts.length > MAX_LOOKUP_TABLES) {
      return { ok: false, reason: "lookup_tables" };
    }
    for (const entry of rawAlts) {
      const addr = asAddress(entry);
      if (addr === null) return { ok: false, reason: "lookup_table_address" };
      lookupTables.push(addr);
    }
  }

  return { ok: true, stepRequestId, instructions, txBase64, lookupTables };
}

/** Parses a Relay `POST /quote` JSON body into a validated `RelayQuote`. */
export function parseRelayQuote(json: unknown, request: QuoteRequest, nowMs: number): RelayParse {
  const body = asRecord(json);
  const details = asRecord(body?.["details"]);
  if (body === null || details === null) return bad("envelope");

  const fees = asRecord(body["fees"]);
  const appFee = asRecord(fees?.["app"]);
  const appFeeAmt = appFee?.["amount"];
  if (appFeeAmt !== undefined && appFeeAmt !== null && appFeeAmt !== "0" && appFeeAmt !== 0) {
    return bad("platform_fee");
  }
  let relayerServiceFee: Raw | null = null;
  const relayerSvc = asRecord(fees?.["relayerService"]);
  if (relayerSvc !== null && relayerSvc["amount"] !== undefined && relayerSvc["amount"] !== null) {
    const amt = rawOf(relayerSvc["amount"]);
    if (amt === null) return bad("fee_amount");
    if (amt > 0n) {
      if (request.sell === WSOL_MINT && !withinProtocolFeeCap(amt, request.amount)) {
        return bad("protocol_fee_cap");
      }
      relayerServiceFee = raw(amt);
    }
  }

  const stepData = parseStepData(body["steps"]);
  if (!stepData.ok) return bad(stepData.reason);

  const rawReqId = body["requestId"] ?? stepData.stepRequestId;
  if (typeof rawReqId !== "string" || !PRINTABLE_ID.test(rawReqId)) return bad("request_id");

  const opRaw = details["operation"];
  const operation = typeof opRaw === "string" && PRINTABLE_ID.test(opRaw) ? opRaw : "swap";

  const curIn = asRecord(details["currencyIn"]);
  const curOut = asRecord(details["currencyOut"]);
  const inMeta = asRecord(curIn?.["currency"]);
  const outMeta = asRecord(curOut?.["currency"]);
  if (curIn === null || curOut === null) return bad("currencies");

  const amountIn = rawOf(curIn["amount"]);
  const out = rawOf(curOut["amount"]);
  if (amountIn === null || out === null) return bad("amounts");
  if (out === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  let providerMin: Raw | null = null;
  if (curOut["minimumAmount"] !== undefined && curOut["minimumAmount"] !== null) {
    providerMin = rawOf(curOut["minimumAmount"]);
    if (providerMin === null) return bad("minimum_amount");
  }
  const effectiveMin = providerMin ?? floorAfterSlippage(out, request.slippageBps);

  const echo = checkEcho(request, {
    inMint: normalizeToken(inMeta?.["address"], request.sell),
    outMint: normalizeToken(outMeta?.["address"], request.buy),
    amountIn,
    out,
    providerMin: effectiveMin,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  let expiresAt: UnixMs | null = null;
  const expRaw = details["expiresAt"] ?? body["expiresAt"];
  if (expRaw !== undefined && expRaw !== null) {
    const ms =
      typeof expRaw === "number"
        ? expRaw
        : typeof expRaw === "string"
          ? Date.parse(expRaw)
          : Number.NaN;
    if (!Number.isFinite(ms)) return bad("expires_at");
    if (ms <= nowMs) return { ok: false, status: "no_route", reason: "expired" };
    expiresAt = unixMs(Math.min(ms, nowMs + RELAY_MAX_TTL_MS));
  }

  const route: RouteHop[] = [
    { venue: "Relay", inMint: request.sell, outMint: request.buy, shareBps: 10_000 },
  ];

  return {
    ok: true,
    quote: {
      requestId: rawReqId,
      out,
      providerMin,
      effectiveMin,
      relayerServiceFee,
      operation,
      instructions: stepData.instructions,
      txBase64: stepData.txBase64,
      lookupTables: stepData.lookupTables,
      route,
      routeHash: routeHash("relay", [operation, request.sell, request.buy]),
      expiresAt,
    },
  };
}
