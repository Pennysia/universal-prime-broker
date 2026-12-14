/**
 * Strict parser for RocketX Solana DEX responses (`GET /v1/quotation` and `POST /v1/swap`,
 * rocketx/NOTES.md). Filters strictly to on-chain DEX routes (`exchange_type === "DEX"`),
 * ignoring all CEX and deposit-address privacy routes.
 */
import { withinProtocolFeeCap } from "@upb/core/fees";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { WSOL_MINT } from "@upb/solana/constants";
import { decimalToRaw } from "../decimal-amount";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { routeHash } from "../route";

const PRINTABLE = /^[!-~ ]{1,64}$/;

export interface RocketxParsedQuote {
  readonly out: Raw;
  readonly protocolFeeRaw: Raw | null;
  readonly fromTokenId: number;
  readonly toTokenId: number;
  readonly exchange: string;
  readonly route: { readonly hops: RouteHop[] };
  readonly routeHash: string;
}

export type RocketxParseResult =
  | { readonly ok: true; readonly quote: RocketxParsedQuote }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): RocketxParseResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function tokenMatches(info: Record<string, unknown>, expectedMint: string): boolean {
  const addr = info["contract_address"];
  if (expectedMint === WSOL_MINT) {
    return addr === undefined || addr === null || addr === "" || addr === WSOL_MINT;
  }
  return addr === expectedMint;
}

export function parseRocketxQuotation(
  json: unknown,
  request: QuoteRequest,
  buyDecimals: number,
  sellDecimals?: number,
): RocketxParseResult {
  const root = asRecord(json);
  if (root === null) return bad("envelope");
  if (typeof root["err"] === "string" && root["err"].length > 0) {
    return { ok: false, status: "unavailable", reason: "api_error" };
  }
  const quotes = root["quotes"];
  if (!Array.isArray(quotes)) return bad("quotes_array");

  let best: RocketxParsedQuote | null = null;
  for (const item of quotes) {
    const q = asRecord(item);
    const ex = asRecord(q?.["exchangeInfo"]);
    const fromInfo = asRecord(q?.["fromTokenInfo"]);
    const toInfo = asRecord(q?.["toTokenInfo"]);
    if (q === null || ex === null || fromInfo === null || toInfo === null) continue;
    // Strictly on-chain DEX routes only — never CEX or deposit-address routes.
    if (ex["exchange_type"] !== "DEX") continue;
    if (!tokenMatches(fromInfo, request.sell) || !tokenMatches(toInfo, request.buy)) continue;

    const fromId = fromInfo["id"];
    const toId = toInfo["id"];
    if (
      typeof fromId !== "number" ||
      !Number.isInteger(fromId) ||
      fromId <= 0 ||
      typeof toId !== "number" ||
      !Number.isInteger(toId) ||
      toId <= 0
    ) {
      continue;
    }

    const out = decimalToRaw(q["toAmount"], buyDecimals);
    if (out === null || out === 0n) continue;

    let protocolFeeRaw: Raw | null = null;
    const rawEstFee = q["estFee"];
    if (
      sellDecimals !== undefined &&
      rawEstFee !== undefined &&
      rawEstFee !== null &&
      rawEstFee !== 0 &&
      rawEstFee !== "0"
    ) {
      const feeRaw = decimalToRaw(rawEstFee, sellDecimals);
      if (feeRaw !== null && feeRaw > 0n) {
        if (!withinProtocolFeeCap(feeRaw, request.amount)) continue;
        protocolFeeRaw = feeRaw;
      }
    }

    const nameRaw = ex["title"] ?? ex["keyword"];
    const exchange =
      typeof nameRaw === "string" && PRINTABLE.test(nameRaw.trim()) ? nameRaw.trim() : "DEX";

    if (best === null || out > best.out) {
      const hops: RouteHop[] = [
        {
          venue: `RocketX (${exchange})`,
          inMint: request.sell,
          outMint: request.buy,
          shareBps: 10_000,
        },
      ];
      best = {
        out,
        protocolFeeRaw,
        fromTokenId: fromId,
        toTokenId: toId,
        exchange,
        route: { hops },
        routeHash: routeHash("rocketx", [exchange, request.sell, request.buy]),
      };
    }
  }

  if (best === null) return { ok: false, status: "no_route", reason: "no_dex_route" };
  return { ok: true, quote: best };
}

export function parseRocketxSwapTx(json: unknown): string | null {
  const root = asRecord(json);
  const swap = asRecord(root?.["swap"]);
  const tx = asRecord(swap?.["tx"]);
  const data = tx?.["data"];
  if (typeof data === "string" && data.length > 0) return data;
  const dataRec = asRecord(data);
  const swapTx = dataRec?.["swapTransaction"];
  return typeof swapTx === "string" && swapTx.length > 0 ? swapTx : null;
}
