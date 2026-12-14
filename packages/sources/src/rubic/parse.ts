/**
 * Strict parser for Rubic Solana same-chain swap responses (`POST /api/routes/quoteBest` and
 * `POST /api/routes/swap`, rubic/NOTES.md). Enforces SOLANA chain echo, `swapType === "on-chain"`,
 * zero platform/protocol fees, and exact bigint conversion of decimal output amounts.
 */
import { ceilDiv } from "@upb/core/bps";
import { MAX_PROTOCOL_FEE_BPS, withinProtocolFeeCap } from "@upb/core/fees";
import { type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { decimalToRaw } from "../decimal-amount";
import type { ProviderFailure } from "../http-source";
import { asRecord } from "../instruction";
import { routeHash } from "../route";

const PRINTABLE = /^[!-~ ]{1,64}$/;

export interface RubicParsedQuote {
  readonly id: string;
  readonly providerType: string;
  readonly out: Raw;
  readonly providerMin: Raw | null;
  readonly protocolFeeRaw: Raw | null;
  readonly route: { readonly hops: RouteHop[] };
  readonly routeHash: string;
}

export type RubicParseResult =
  | { readonly ok: true; readonly quote: RubicParsedQuote }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): RubicParseResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

function parsePercentToBps(value: unknown): number | null {
  if (value === undefined || value === null || value === 0) return 0;
  const text =
    typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,3}(?:\.\d{1,4})?$/.test(text)) return null;
  const [wholePart = "0", fracPart = ""] = text.split(".");
  const bps = Number(wholePart) * 100 + Math.round(Number(`0.${fracPart}`) * 100);
  return Number.isFinite(bps) && bps >= 0 ? bps : null;
}

export function parseRubicQuote(
  json: unknown,
  request: QuoteRequest,
  buyDecimals: number,
): RubicParseResult {
  const root = asRecord(json);
  const tokens = asRecord(root?.["tokens"]);
  const from = asRecord(tokens?.["from"]);
  const to = asRecord(tokens?.["to"]);
  const estimate = asRecord(root?.["estimate"]);
  if (root === null || from === null || to === null || estimate === null) return bad("envelope");

  if (root["swapType"] !== "on-chain") return bad("swap_type");
  if (from["blockchain"] !== "SOLANA" || to["blockchain"] !== "SOLANA") {
    return bad("chain_mismatch");
  }
  if (from["address"] !== request.sell || to["address"] !== request.buy) {
    return bad("mint_mismatch");
  }

  const id = root["id"];
  if (typeof id !== "string" || id.length === 0 || id.length > 128) return bad("quote_id");

  const providerRaw = root["providerType"];
  if (typeof providerRaw !== "string" || !PRINTABLE.test(providerRaw.trim())) {
    return bad("provider_type");
  }
  const providerType = providerRaw.trim();

  // Enforce <= 1.00% protocol fee cap on Rubic percentFees; refuse fixed SOL surcharges.
  let protocolFeeRaw: Raw | null = null;
  const fees = asRecord(root["fees"]);
  if (fees !== null) {
    const pct = asRecord(fees["percentFees"]);
    if (pct !== null && pct["percent"] !== undefined && pct["percent"] !== null) {
      const bps = parsePercentToBps(pct["percent"]);
      if (bps === null || bps > MAX_PROTOCOL_FEE_BPS) return bad("platform_fee");
      if (bps > 0) {
        const feeAmt = ceilDiv(request.amount * BigInt(bps), 10_000n);
        if (!withinProtocolFeeCap(feeAmt, request.amount)) return bad("platform_fee");
        protocolFeeRaw = raw(feeAmt);
      }
    }
    const gas = asRecord(fees["gasTokenFees"]);
    if (gas !== null) {
      const proto = asRecord(gas["protocol"]);
      const prov = asRecord(gas["provider"]);
      const zeroText = (v: unknown) =>
        v === undefined ||
        v === null ||
        v === 0 ||
        (typeof v === "string" && /^0+(?:\.0+)?$/.test(v.trim()));
      if (proto !== null && !zeroText(proto["fixedAmount"])) return bad("protocol_fee");
      if (prov !== null && !zeroText(prov["fixedAmount"])) return bad("provider_fee");
    }
  }

  const out = decimalToRaw(estimate["destinationTokenAmount"], buyDecimals);
  if (out === null) return bad("out_amount");
  if (out === 0n) return { ok: false, status: "no_route", reason: "zero_out" };

  let providerMin: Raw | null = null;
  if (
    estimate["destinationTokenMinAmount"] !== undefined &&
    estimate["destinationTokenMinAmount"] !== null
  ) {
    providerMin = decimalToRaw(estimate["destinationTokenMinAmount"], buyDecimals);
    if (providerMin === null || providerMin > out) return bad("min_amount");
  }

  const hops: RouteHop[] = [
    {
      venue: `Rubic (${providerType})`,
      inMint: request.sell,
      outMint: request.buy,
      shareBps: 10_000,
    },
  ];
  return {
    ok: true,
    quote: {
      id,
      providerType,
      out,
      providerMin,
      protocolFeeRaw,
      route: { hops },
      routeHash: routeHash("rubic", [providerType, request.sell, request.buy]),
    },
  };
}

export function parseRubicSwapTx(json: unknown): string | null {
  const root = asRecord(json);
  const tx = asRecord(root?.["transaction"]);
  const data = tx?.["data"];
  return typeof data === "string" && data.length > 0 ? data : null;
}
