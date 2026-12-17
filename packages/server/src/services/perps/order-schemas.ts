/**
 * Strict request body schemas for Perps execution routes (`build` and `submit`).
 * Fails closed on invalid addresses, unsupported venues/actions, malformed decimals, or invalid enums.
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { base58Decode } from "@upb/core/model/base58";
import type { Schema } from "../../http/types";
import type {
  PerpsOrderAction,
  PerpsOrderBuildRequest,
  PerpsOrderSubmitRequest,
} from "./order-types";
import type { PerpsOrderType, PerpsTimeInForce } from "./tpsl-guardrails";
import { type PerpsVenueId, SOLANA_NATIVE_PERPS_VENUES } from "./types";

const VALID_VENUES = new Set<PerpsVenueId>(SOLANA_NATIVE_PERPS_VENUES);
const VALID_ACTIONS = new Set<PerpsOrderAction>([
  "open",
  "close",
  "deposit",
  "withdraw",
  "tpsl",
  "cancel",
]);
const VALID_ORDER_TYPES = new Set<PerpsOrderType>(["market", "limit"]);
const VALID_TIFS = new Set<PerpsTimeInForce>(["GTC", "IOC", "ALO"]);
const SYMBOL_RE = /^[A-Za-z0-9]{1,16}$/;
const DECIMAL_RE = /^\d+(?:\.\d{1,12})?$/;

function parseOptDecimalText(
  raw: unknown,
  field: string,
): { ok: true; value: string | undefined } | { ok: false; issue: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: undefined };
  const text =
    typeof raw === "string"
      ? raw.trim()
      : typeof raw === "number" && Number.isFinite(raw)
        ? String(raw)
        : null;
  if (text === null || !DECIMAL_RE.test(text)) {
    return { ok: false, issue: `${field} must be a positive decimal string` };
  }
  return { ok: true, value: text };
}

export const PerpsBuildBodySchema: Schema<PerpsOrderBuildRequest> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };
    const venue = obj["venue"];
    if (typeof venue !== "string" || !VALID_VENUES.has(venue as PerpsVenueId)) {
      return {
        ok: false,
        issues: ["venue must be pacifica, phoenix, jupiter_perps, gmtrade, or bulk"],
      };
    }
    const action = obj["action"];
    if (typeof action !== "string" || !VALID_ACTIONS.has(action as PerpsOrderAction)) {
      return {
        ok: false,
        issues: ["action must be open, close, deposit, withdraw, tpsl, or cancel"],
      };
    }
    const rawSym = typeof obj["symbol"] === "string" ? obj["symbol"].trim() : "";
    if (!SYMBOL_RE.test(rawSym)) {
      return { ok: false, issues: ["symbol must be 1-16 alphanumeric characters"] };
    }
    const wallet = typeof obj["wallet"] === "string" ? obj["wallet"].trim() : "";
    const bytes = wallet.length >= 32 && wallet.length <= 44 ? base58Decode(wallet) : null;
    if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    const side = obj["side"];
    if (side !== undefined && side !== "long" && side !== "short") {
      return { ok: false, issues: ["side must be 'long' or 'short'"] };
    }
    const orderType = obj["orderType"];
    if (
      orderType !== undefined &&
      (typeof orderType !== "string" || !VALID_ORDER_TYPES.has(orderType as PerpsOrderType))
    ) {
      return { ok: false, issues: ["orderType must be 'market' or 'limit'"] };
    }
    const tif = obj["tif"];
    if (
      tif !== undefined &&
      (typeof tif !== "string" || !VALID_TIFS.has(tif as PerpsTimeInForce))
    ) {
      return { ok: false, issues: ["tif must be 'GTC', 'IOC', or 'ALO'"] };
    }

    const col = parseOptDecimalText(obj["collateralUsd"], "collateralUsd");
    if (!col.ok) return { ok: false, issues: [col.issue] };
    const size = parseOptDecimalText(obj["sizeBase"], "sizeBase");
    if (!size.ok) return { ok: false, issues: [size.issue] };
    const limitPx = parseOptDecimalText(obj["limitPriceUsd"], "limitPriceUsd");
    if (!limitPx.ok) return { ok: false, issues: [limitPx.issue] };
    const tpPx = parseOptDecimalText(obj["takeProfitPriceUsd"], "takeProfitPriceUsd");
    if (!tpPx.ok) return { ok: false, issues: [tpPx.issue] };
    const slPx = parseOptDecimalText(obj["stopLossPriceUsd"], "stopLossPriceUsd");
    if (!slPx.ok) return { ok: false, issues: [slPx.issue] };

    const rawLev = obj["leverage"];
    if (rawLev !== undefined && (typeof rawLev !== "number" || !Number.isFinite(rawLev))) {
      return { ok: false, issues: ["leverage must be a finite number"] };
    }
    const rawRatio = obj["closeRatioBps"];
    if (
      rawRatio !== undefined &&
      (typeof rawRatio !== "number" ||
        !Number.isInteger(rawRatio) ||
        rawRatio < 100 ||
        rawRatio > 10_000)
    ) {
      return { ok: false, issues: ["closeRatioBps must be an integer between 100 and 10000"] };
    }
    const rawOrderId = obj["venueOrderId"];
    if (
      rawOrderId !== undefined &&
      (typeof rawOrderId !== "string" ||
        rawOrderId.trim().length === 0 ||
        rawOrderId.trim().length > 128)
    ) {
      return { ok: false, issues: ["venueOrderId must be a non-empty string (<= 128 chars)"] };
    }
    const rawIso = obj["isolated"];
    if (rawIso !== undefined && typeof rawIso !== "boolean") {
      return { ok: false, issues: ["isolated must be a boolean"] };
    }
    const rawMode = obj["executionMode"];
    if (rawMode !== undefined && rawMode !== "standard" && rawMode !== "mev_protect") {
      return { ok: false, issues: ["executionMode must be 'standard' or 'mev_protect'"] };
    }

    return {
      ok: true,
      value: {
        venue: venue as PerpsVenueId,
        action: action as PerpsOrderAction,
        symbol: rawSym.toUpperCase(),
        wallet,
        ...(side !== undefined ? { side } : {}),
        ...(orderType !== undefined ? { orderType: orderType as PerpsOrderType } : {}),
        ...(tif !== undefined ? { tif: tif as PerpsTimeInForce } : {}),
        ...(limitPx.value !== undefined ? { limitPriceUsd: limitPx.value } : {}),
        ...(tpPx.value !== undefined ? { takeProfitPriceUsd: tpPx.value } : {}),
        ...(slPx.value !== undefined ? { stopLossPriceUsd: slPx.value } : {}),
        ...(col.value !== undefined ? { collateralUsd: col.value } : {}),
        ...(rawLev !== undefined ? { leverage: rawLev } : {}),
        ...(size.value !== undefined ? { sizeBase: size.value } : {}),
        ...(rawRatio !== undefined ? { closeRatioBps: rawRatio } : {}),
        ...(rawOrderId !== undefined ? { venueOrderId: rawOrderId.trim() } : {}),
        ...(rawIso !== undefined ? { isolated: rawIso } : {}),
        ...(rawMode !== undefined ? { executionMode: rawMode } : {}),
      },
    };
  },
};

export const PerpsSubmitBodySchema: Schema<PerpsOrderSubmitRequest> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };

    if (
      typeof obj["signedTransaction"] === "string" &&
      obj["signedTransaction"].trim().length > 0
    ) {
      return { ok: true, value: { signedTransaction: obj["signedTransaction"].trim() } };
    }
    if (Array.isArray(obj["signatures"]) && obj["signatures"].length > 0) {
      const sigs: { id: string; signature: string }[] = [];
      for (const row of obj["signatures"]) {
        const r =
          typeof row === "object" && row !== null && !Array.isArray(row)
            ? (row as Record<string, unknown>)
            : null;
        if (
          r === null ||
          typeof r["id"] !== "string" ||
          r["id"].trim() === "" ||
          typeof r["signature"] !== "string" ||
          r["signature"].trim() === ""
        ) {
          return {
            ok: false,
            issues: ["each signature entry requires non-empty id and signature"],
          };
        }
        sigs.push({ id: r["id"].trim(), signature: r["signature"].trim() });
      }
      return { ok: true, value: { signatures: sigs } };
    }
    return { ok: false, issues: ["body requires signedTransaction or signatures array"] };
  },
};
