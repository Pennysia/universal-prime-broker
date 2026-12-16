/** Request query & body schemas for Solana Perps public HTTP routes. */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { base58Decode } from "@upb/core/model/base58";
import type { Schema } from "../../http/types";
import { type L2PerpsVenueId, normalizeBookSymbol } from "./orderbook";
import {
  ALL_PERPS_VENUES,
  L2_PERPS_VENUES,
  type PerpsOrderInput,
  type PerpsVenueId,
} from "./types";

const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;
const VALID_VENUES: ReadonlySet<string> = new Set<PerpsVenueId>(ALL_PERPS_VENUES);
const VALID_L2_VENUES: ReadonlySet<string> = new Set<L2PerpsVenueId>(L2_PERPS_VENUES);

export const BookQuerySchema: Schema<{ symbol: string; venue?: L2PerpsVenueId }> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const obj = input as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (key !== "symbol" && key !== "venue") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const rawSym = typeof obj["symbol"] === "string" ? obj["symbol"] : "";
    const symbol = normalizeBookSymbol(rawSym);
    if (symbol === null) {
      return { ok: false, issues: ["symbol must be 1-16 alphanumeric characters"] };
    }
    const rawVenue = obj["venue"];
    if (rawVenue !== undefined) {
      if (typeof rawVenue !== "string" || !VALID_L2_VENUES.has(rawVenue)) {
        return { ok: false, issues: [`venue must be one of: ${L2_PERPS_VENUES.join(", ")}`] };
      }
      return { ok: true, value: { symbol, venue: rawVenue as L2PerpsVenueId } };
    }
    return { ok: true, value: { symbol } };
  },
};

export const AccountQuerySchema: Schema<{ wallet: string }> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const obj = input as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (key !== "wallet") return { ok: false, issues: [`unknown query parameter: ${key}`] };
    }
    const raw = typeof obj["wallet"] === "string" ? obj["wallet"].trim() : "";
    const bytes = raw.length >= 32 && raw.length <= 44 ? base58Decode(raw) : null;
    if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    return { ok: true, value: { wallet: raw } };
  },
};

export const PreviewBodySchema: Schema<PerpsOrderInput> = {
  parse(input) {
    const obj =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    if (obj === null) return { ok: false, issues: ["body must be a JSON object"] };

    const rawSymbol = typeof obj["symbol"] === "string" ? obj["symbol"].trim().toUpperCase() : "";
    if (!SYMBOL_RE.test(rawSymbol)) {
      return { ok: false, issues: ["symbol must be 1-16 uppercase alphanumeric characters"] };
    }
    const side = obj["side"];
    if (side !== "long" && side !== "short") {
      return { ok: false, issues: ["side must be 'long' or 'short'"] };
    }
    const rawCol = obj["collateralUsd"];
    const collateralUsd =
      typeof rawCol === "string"
        ? rawCol.trim()
        : typeof rawCol === "number" && Number.isFinite(rawCol)
          ? String(rawCol)
          : "";
    if (collateralUsd === "") {
      return { ok: false, issues: ["collateralUsd is required"] };
    }
    const leverage = obj["leverage"];
    if (typeof leverage !== "number" || !Number.isFinite(leverage)) {
      return { ok: false, issues: ["leverage must be a finite number"] };
    }
    const rawVenue = obj["venue"];
    let venue: PerpsVenueId | undefined;
    if (rawVenue !== undefined) {
      if (typeof rawVenue !== "string" || !VALID_VENUES.has(rawVenue)) {
        return { ok: false, issues: [`venue must be one of: ${ALL_PERPS_VENUES.join(", ")}`] };
      }
      venue = rawVenue as PerpsVenueId;
    }

    return {
      ok: true,
      value: {
        symbol: rawSymbol,
        side,
        collateralUsd,
        leverage,
        ...(venue !== undefined ? { venue } : {}),
      },
    };
  },
};

export const PreviewQuerySchema: Schema<PerpsOrderInput> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const obj = input as Record<string, unknown>;
    const rawLev = obj["leverage"];
    const leverage = typeof rawLev === "string" && rawLev.trim() !== "" ? Number(rawLev) : rawLev;
    return PreviewBodySchema.parse({ ...obj, leverage });
  },
};
