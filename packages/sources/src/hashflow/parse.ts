/**
 * Hashflow Taker API v3 response parsers (hashflow/NOTES.md): `/market-makers`, `/price-levels`
 * and `/rfq`. Every token amount must arrive as canonical decimal text (JSON numbers are
 * refused, never read through `Number`). Split quotes (`quotes.length > 1`) and `status: "fail"`
 * map to `no_route`; any fee, sponsor, cross-chain, EVM or mismatched trader field is refused
 * as `invalid_response`.
 */
import type { Address } from "@solana/kit";
import { type Mint, type Raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { ProviderFailure } from "../http-source";
import { asAddress, asMint, asRecord } from "../instruction";
import { rawOf } from "../route";
import { SOLANA_CHAIN, SOLANA_CHAIN_ID } from "./program";

export const MAX_MARKET_MAKERS = 100;
export const MAX_PRICE_LEVELS = 256;

const MAKER_RE = /^[\w.-]{1,64}$/;
const HEX_32 = /^0x([0-9a-fA-F]{64})$/;
const HEX_65 = /^0x([0-9a-fA-F]{130})$/;
/** Unix timestamp upper bound in seconds (~year 33658); rejects accidental millisecond values. */
const MAX_UNIX_SECONDS = 1_000_000_000_000;

export type HashflowParse<T> =
  | { ok: true; value: T }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = <T>(reason: string): HashflowParse<T> => ({
  ok: false,
  status: "invalid_response",
  reason,
});

const noRoute = <T>(reason: string): HashflowParse<T> => ({
  ok: false,
  status: "no_route",
  reason,
});

function isSolanaChain(value: unknown): boolean {
  const chain = asRecord(value);
  return (
    chain !== null &&
    chain["chainType"] === SOLANA_CHAIN.chainType &&
    chain["chainId"] === SOLANA_CHAIN_ID
  );
}

function present(record: Record<string, unknown>, key: string): boolean {
  return record[key] !== undefined && record[key] !== null;
}

const FEE_FIELDS = ["feesBps", "fee", "feeRecipient", "feeAmount"] as const;
const SPONSOR_FIELDS = ["sponsor", "feePayer"] as const;
const QUOTE_OBJ_FORBIDDEN = ["xChainFeeEstimate", "targetContract", "calldata", "value"] as const;
const QUOTE_DATA_FORBIDDEN = ["dstPool", "externalAccount", "dstExternalAccount"] as const;

function checkForbidden(record: Record<string, unknown>, extra: readonly string[]): string | null {
  for (const field of FEE_FIELDS) if (present(record, field)) return "platform_fee";
  for (const field of SPONSOR_FIELDS) if (present(record, field)) return "sponsor";
  for (const field of extra) if (present(record, field)) return `forbidden_${field}`;
  return null;
}

/** Parses `GET /taker/v3/market-makers` → validated, deduplicated market-maker ids. */
export function parseMarketMakers(json: unknown): HashflowParse<string[]> {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  const list = body["marketMakers"];
  if (!Array.isArray(list) || list.length > MAX_MARKET_MAKERS) return bad("market_makers");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== "string" || !MAKER_RE.test(item)) return bad("market_maker_name");
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return { ok: true, value: out };
}

export interface RawPriceLevel {
  readonly q: string;
  readonly p: string;
}

export interface MakerPriceLevels {
  readonly maker: string;
  readonly levels: readonly RawPriceLevel[];
}

/**
 * Parses `GET /taker/v3/price-levels` and extracts incremental `{ q, p }` string levels for
 * the `(sell, buy)` pair. Rejects non-string `q`/`p` so floats never touch amounts or prices.
 */
export function parsePriceLevels(
  json: unknown,
  sell: Mint,
  buy: Mint,
): HashflowParse<MakerPriceLevels[]> {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["status"] === "fail") return noRoute("status_fail");
  if (body["status"] !== "success") return bad("status");
  if (present(body, "baseChain") && !isSolanaChain(body["baseChain"])) return bad("chain");
  const levelsByMaker = asRecord(body["levels"]);
  if (levelsByMaker === null) return bad("levels");
  const entries = Object.entries(levelsByMaker);
  if (entries.length > MAX_MARKET_MAKERS) return bad("too_many_makers");

  const out: MakerPriceLevels[] = [];
  for (const [maker, pairs] of entries) {
    if (!MAKER_RE.test(maker) || !Array.isArray(pairs)) return bad("maker_levels");
    for (const item of pairs) {
      const entry = asRecord(item);
      const pair = asRecord(entry?.["pair"]);
      if (entry === null || pair === null) return bad("pair_entry");
      const base = asMint(pair["baseToken"]);
      const quote = asMint(pair["quoteToken"]);
      if (base !== sell || quote !== buy) continue;
      const rawLevels = entry["levels"];
      if (!Array.isArray(rawLevels) || rawLevels.length > MAX_PRICE_LEVELS) {
        return bad("pair_levels");
      }
      if (rawLevels.length === 0) continue;
      const parsed: RawPriceLevel[] = [];
      for (const lvl of rawLevels) {
        const rec = asRecord(lvl);
        const q = rec?.["q"];
        const p = rec?.["p"];
        if (typeof q !== "string" || typeof p !== "string") return bad("level_not_string");
        parsed.push({ q, p });
      }
      out.push({ maker, levels: parsed });
    }
  }
  return { ok: true, value: out };
}

export interface ParsedRfqQuote {
  readonly baseToken: Mint;
  readonly quoteToken: Mint;
  readonly baseTokenAmount: Raw;
  readonly quoteTokenAmount: Raw;
  readonly trader: Address;
  readonly pool: Address;
  readonly txid: Uint8Array;
  readonly txidHex: string;
  readonly signature: Uint8Array;
  readonly recoveryId: 0 | 1;
  readonly quoteExpirySec: bigint;
  readonly expiresAt: UnixMs;
}

function parseHexBytes(value: unknown, pattern: RegExp): { bytes: Uint8Array; hex: string } | null {
  if (typeof value !== "string") return null;
  const match = pattern.exec(value);
  if (match === null) return null;
  const hex = (match[1] ?? "").toLowerCase();
  return { bytes: new Uint8Array(Buffer.from(hex, "hex")), hex: `0x${hex}` };
}

function parseExpirySeconds(value: unknown): { sec: bigint; ms: UnixMs } | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  if (value <= 0 || value >= MAX_UNIX_SECONDS) return null;
  return { sec: BigInt(value), ms: unixMs(value * 1000) };
}

/**
 * Parses `POST /taker/v3/rfq` into one structurally validated signed quote. Does not check
 * request mint/amount echo or clock expiry — those live in `check.ts`.
 */
export function parseRfqResponse(json: unknown): HashflowParse<ParsedRfqQuote> {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["status"] === "fail") return noRoute("status_fail");
  if (body["status"] !== "success") return bad("status");
  const quotes = body["quotes"];
  if (!Array.isArray(quotes)) return bad("quotes");
  if (quotes.length === 0) return noRoute("no_quotes");
  if (quotes.length > 1) return noRoute("split_quote");

  const quoteObj = asRecord(quotes[0]);
  if (quoteObj === null) return bad("quote_shape");
  const objRefused = checkForbidden(quoteObj, QUOTE_OBJ_FORBIDDEN);
  if (objRefused !== null) return bad(objRefused);

  const data = asRecord(quoteObj["quoteData"]);
  if (data === null) return bad("quote_data");
  const dataRefused = checkForbidden(data, QUOTE_DATA_FORBIDDEN);
  if (dataRefused !== null) return bad(dataRefused);

  if (!isSolanaChain(data["baseChain"]) || !isSolanaChain(data["quoteChain"])) return bad("chain");
  const baseToken = asMint(data["baseToken"]);
  const quoteToken = asMint(data["quoteToken"]);
  if (baseToken === null || quoteToken === null) return bad("mints");

  const baseTokenAmount = rawOf(data["baseTokenAmount"]);
  const quoteTokenAmount = rawOf(data["quoteTokenAmount"]);
  if (baseTokenAmount === null || quoteTokenAmount === null) return bad("amounts");

  const trader = asAddress(data["trader"]);
  const pool = asAddress(data["pool"]);
  if (trader === null || pool === null) return bad("addresses");
  if (present(data, "effectiveTrader")) {
    const effective = asAddress(data["effectiveTrader"]);
    if (effective !== trader) return bad("effective_trader");
  }

  const txid = parseHexBytes(data["txid"], HEX_32);
  if (txid === null) return bad("txid");
  const sig = parseHexBytes(quoteObj["signature"], HEX_65);
  if (sig === null) return bad("signature");
  const recoveryId = sig.bytes[64];
  if (recoveryId !== 0 && recoveryId !== 1) return bad("recovery_id");

  const expiry = parseExpirySeconds(data["quoteExpiry"]);
  if (expiry === null) return bad("quote_expiry");

  return {
    ok: true,
    value: {
      baseToken,
      quoteToken,
      baseTokenAmount,
      quoteTokenAmount,
      trader,
      pool,
      txid: txid.bytes,
      txidHex: txid.hex,
      signature: sig.bytes.subarray(0, 64),
      recoveryId,
      quoteExpirySec: expiry.sec,
      expiresAt: expiry.ms,
    },
  };
}
