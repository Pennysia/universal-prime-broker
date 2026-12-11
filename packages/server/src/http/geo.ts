/**
 * Trusted-proxy country-header geoblocking. Country headers are read ONLY when
 * `trustedProxyHops > 0` and the socket peer is a trusted reverse proxy (loopback or a
 * configured CIDR via `../infra/client-ip`). Client-spoofed headers from untrusted peers
 * are ignored.
 */
import type { ErrorBody } from "@upb/core/model/errors";
import { createTrustedProxyMatcher, isTrustedProxy } from "../infra/client-ip";
import { json } from "./respond";

/** Edge country headers checked in order of precedence. */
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
    if (code !== null) out.add(code);
  }
  return out;
}

/**
 * Reads the first non-empty country header in precedence order (`cf-ipcountry`,
 * `x-vercel-ip-country`, `x-country`). Stops at the first non-empty header so a malformed or
 * pseudo-code value from an edge proxy (e.g. `T1`) never falls through to a lower-precedence
 * header.
 */
function readCountryHeader(headers: Headers): string | null {
  for (const name of COUNTRY_HEADERS) {
    const raw = headers.get(name);
    if (raw === null || raw.trim() === "") continue;
    return normalizeCountryCode(raw);
  }
  return null;
}

/**
 * Checks whether a request from `peer` with `headers` is blocked under `config`.
 *
 * - Empty `blockedCountries` turns geoblocking off (`{ ok: true, country: null }`).
 * - Untrusted peers or `trustedProxyHops <= 0` ignore country headers (`{ ok: true, country: null }`).
 * - Trusted peers resolve the normalized 2-letter country code and block when listed.
 */
export function checkGeo(peer: string, headers: Headers, config: GeoConfig): GeoResult {
  const blocked = blockedSet(config.blockedCountries);
  if (blocked.size === 0) return { ok: true, country: null };
  if (config.trustedProxyHops <= 0 || !isTrustedProxy(peer, config.trustedProxyCidrs)) {
    return { ok: true, country: null };
  }
  const country = readCountryHeader(headers);
  if (country !== null && blocked.has(country)) return { ok: false, country };
  return { ok: true, country };
}

/** Pre-compiles blocked country codes and trusted proxy CIDRs for per-request checks. */
export function createGeoChecker(config: GeoConfig): (peer: string, headers: Headers) => GeoResult {
  const blocked = blockedSet(config.blockedCountries);
  if (blocked.size === 0 || config.trustedProxyHops <= 0) {
    return () => ({ ok: true, country: null });
  }
  const isTrusted = createTrustedProxyMatcher(config.trustedProxyCidrs);
  return (peer, headers) => {
    if (!isTrusted(peer)) return { ok: true, country: null };
    const country = readCountryHeader(headers);
    if (country !== null && blocked.has(country)) return { ok: false, country };
    return { ok: true, country };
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
