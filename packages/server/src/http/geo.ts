/**
 * Trusted-proxy country-header geoblocking. Country headers are read ONLY when
 * `trustedProxyHops > 0` and the socket peer is a trusted reverse proxy (loopback or a
 * configured CIDR via `../infra/client-ip`). Client-spoofed headers from untrusted peers
 * are ignored.
 */
import type { ErrorBody } from "@upb/core/model/errors";
import { createTrustedProxyMatcher, isTrustedProxy } from "../infra/client-ip";
import { json } from "./respond";

/** Edge country headers inspected fail-closed for blocked jurisdictions. */
export const COUNTRY_HEADERS = ["cf-ipcountry", "x-vercel-ip-country", "x-country"] as const;

/** HTTP 451 Unavailable For Legal Reasons. */
export const GEO_BLOCKED_STATUS = 451;

/** Short, fixed error message that never echoes raw headers or country values. */
export const GEO_BLOCKED_MESSAGE = "This service is not available in your region.";

const ISO_ALPHA2 = /^[A-Z]{2}$/;

export interface GeoConfig {
  readonly blockedCountries: readonly string[];
  readonly trustedProxyHops: number;
  readonly trustedProxyCidrs: readonly string[];
}

export type GeoResult = { ok: true; country: string | null } | { ok: false; country: string };

/** Normalizes a candidate ISO 3166-1 alpha-2 country code, or returns null if malformed. */
export function normalizeCountryCode(value: string | null): string | null {
  if (value === null) return null;
  const code = value.trim().toUpperCase();
  return ISO_ALPHA2.test(code) ? code : null;
}

function blockedSet(codes: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of codes) {
    const code = normalizeCountryCode(raw);
    if (code === null) {
      throw new RangeError("blockedCountries must contain only ISO 3166-1 alpha-2 country codes");
    }
    out.add(code);
  }
  return out;
}

/**
 * Inspects every header in `COUNTRY_HEADERS` (and any comma-joined duplicate values) and fails
 * closed if ANY present value normalizes to a blocked country code. This prevents a client from
 * sending a spoofed higher-precedence header (such as `cf-ipcountry: SG` or `T1`) to shadow a
 * blocked country set by a trusted proxy on `x-vercel-ip-country` or `x-country`.
 *
 * When no present value is blocked, returns `{ ok: true, country }` using the first valid
 * normalized country code in `COUNTRY_HEADERS` order, or `null` if none normalized.
 */
function inspectCountryHeaders(headers: Headers, blocked: ReadonlySet<string>): GeoResult {
  let firstValid: string | null = null;
  for (const name of COUNTRY_HEADERS) {
    const raw = headers.get(name);
    if (raw === null) continue;
    for (const token of raw.split(",")) {
      const code = normalizeCountryCode(token);
      if (code === null) continue;
      if (blocked.has(code)) return { ok: false, country: code };
      if (firstValid === null) firstValid = code;
    }
  }
  return { ok: true, country: firstValid };
}

/**
 * Checks whether a request from `peer` with `headers` is blocked under `config`.
 *
 * - Empty `blockedCountries` turns geoblocking off (`{ ok: true, country: null }`).
 * - Untrusted peers or `trustedProxyHops <= 0` ignore country headers (`{ ok: true, country: null }`).
 * - Trusted peers inspect all supported country headers and fail closed if any matches a blocked code.
 */
export function checkGeo(peer: string, headers: Headers, config: GeoConfig): GeoResult {
  const blocked = blockedSet(config.blockedCountries);
  if (blocked.size === 0) return { ok: true, country: null };
  if (!(config.trustedProxyHops > 0) || !isTrustedProxy(peer, config.trustedProxyCidrs)) {
    return { ok: true, country: null };
  }
  return inspectCountryHeaders(headers, blocked);
}

/** Pre-compiles blocked country codes and trusted proxy CIDRs for per-request checks. */
export function createGeoChecker(config: GeoConfig): (peer: string, headers: Headers) => GeoResult {
  const blocked = blockedSet(config.blockedCountries);
  if (blocked.size === 0 || !(config.trustedProxyHops > 0)) {
    return () => ({ ok: true, country: null });
  }
  const isTrusted = createTrustedProxyMatcher(config.trustedProxyCidrs);
  return (peer, headers) => {
    if (!isTrusted(peer)) return { ok: true, country: null };
    return inspectCountryHeaders(headers, blocked);
  };
}

/**
 * Structured HTTP 451 response using the standard API error envelope (`unavailable`,
 * `Cache-Control: no-store`, security headers) without leaking raw headers or country codes.
 */
export function geoBlockedResponse(): Response {
  const body: ErrorBody = {
    error: {
      code: "unavailable",
      message: GEO_BLOCKED_MESSAGE,
      detail: { reason: "geo_blocked" },
    },
  };
  return json(body, GEO_BLOCKED_STATUS, "no-store");
}
