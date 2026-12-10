/**
 * Route pieces shared by the provider parsers: canonical amounts, share in bps and the stable
 * route hash that names an offer (`${provider}:${routeHash}`).
 */
import { createHash } from "node:crypto";
import { type Raw, raw } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";

/** The most hops a route may have; longer routes cannot fit our guards in one transaction. */
export const MAX_ROUTE_HOPS = 8;
/** The most lookup tables we accept from one route. */
export const MAX_LOOKUP_TABLES = 16;

/** A canonical raw amount from a provider string; null when it is not one. */
export function rawOf(value: unknown): Raw | null {
  if (typeof value !== "string") return null;
  try {
    return raw(value);
  } catch {
    return null;
  }
}

/** A whole share in 1..10,000 bps; null otherwise. */
export function shareBps(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 10_000
    ? value
    : null;
}

/** A provider's impact figure as a finite number, or null. Never used by us, only shown. */
export function finiteOrNull(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(value.trim())) {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 16 hex chars of SHA-256 over the provider and the route's parts, in order. */
export function routeHash(provider: ProviderId, parts: readonly string[]): string {
  const hash = createHash("sha256");
  hash.update(provider);
  for (const part of parts) hash.update(`\u0000${part}`);
  return hash.digest("hex").slice(0, 16);
}
