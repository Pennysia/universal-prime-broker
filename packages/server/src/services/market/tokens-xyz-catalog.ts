/**
 * Optional Tokens.xyz v2 Solana curated catalog & verification loader.
 * Queries `GET https://api.tokens.xyz/v2/lists/tokens?lists=majors,currencies,lsts,rwas,etfs,metals,stocks`
 * using `x-api-key` only when `TOKENS_XYZ_API_KEY` is configured.
 * Fails closed silently when unset or unreachable — never blocks CoinGecko universe loading.
 */
import { isAddress, type Mint, mint as toMint } from "@upb/core/model/amount";
import type { FetchFn, Secret } from "@upb/core/model/runtime";

export const TOKENS_XYZ_LISTS_URL = "https://api.tokens.xyz/v2/lists/tokens";
export const TOKENS_XYZ_CURATED_LISTS = [
  "majors",
  "currencies",
  "lsts",
  "rwas",
  "etfs",
  "metals",
  "stocks",
] as const;

const ALLOWED_LOGO_PREFIXES = [
  "https://assets.tokens.xyz/",
  "https://coin-images.coingecko.com/",
  "https://assets.coingecko.com/",
] as const;

const CATALOG_TIMEOUT_MS = 4_500;

export interface TokensXyzCatalogEntry {
  readonly mint: Mint;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number | null;
  readonly logoUrl: string | null;
  readonly verified: boolean;
  readonly flagged: boolean;
  readonly rank: number | null;
  readonly lists: readonly string[];
}

export interface TokensXyzCatalogResult {
  readonly tokens: readonly TokensXyzCatalogEntry[];
  readonly verifiedMints: ReadonlySet<string>;
  readonly flaggedMints: ReadonlySet<string>;
}

export const EMPTY_TOKENS_XYZ_CATALOG: TokensXyzCatalogResult = {
  tokens: [],
  verifiedMints: new Set<string>(),
  flaggedMints: new Set<string>(),
};

function asObj(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function cleanStr(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanLogo(v: unknown): string | null {
  const url = cleanStr(v);
  if (url === null) return null;
  return ALLOWED_LOGO_PREFIXES.some((prefix) => url.startsWith(prefix)) ? url : null;
}

function cleanDecimals(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 18 ? v : null;
}

function cleanRank(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
}

function isFlaggedAdvisory(advisory: unknown): boolean {
  if (advisory === null || advisory === undefined) return false;
  if (typeof advisory === "string") return advisory.trim().toLowerCase() !== "none";
  const obj = asObj(advisory);
  if (obj === null) return true;
  const status = cleanStr(obj["status"])?.toLowerCase();
  return status !== "none" && status !== "ok";
}

/** Parses Tokens.xyz `/v2/lists/tokens` response defensively, enforcing base58 Solana mints & CSP logos. */
export function parseTokensXyzCatalog(body: unknown): TokensXyzCatalogResult {
  const root = asObj(body);
  const rawList = Array.isArray(body)
    ? body
    : Array.isArray(root?.["tokens"])
      ? root["tokens"]
      : Array.isArray(root?.["items"])
        ? root["items"]
        : Array.isArray(root?.["data"])
          ? root["data"]
          : null;
  if (rawList === null) return EMPTY_TOKENS_XYZ_CATALOG;

  const seen = new Set<string>();
  const tokens: TokensXyzCatalogEntry[] = [];
  const verifiedMints = new Set<string>();
  const flaggedMints = new Set<string>();

  for (const raw of rawList) {
    const obj = asObj(raw);
    if (obj === null) continue;
    const rawMint = cleanStr(obj["mint"]) ?? cleanStr(obj["address"]);
    const symbol = cleanStr(obj["symbol"]);
    const name = cleanStr(obj["name"]) ?? symbol;
    if (rawMint === null || !isAddress(rawMint) || symbol === null || name === null) continue;
    if (seen.has(rawMint)) continue;
    seen.add(rawMint);

    const mintAddr = toMint(rawMint);
    const flagged = isFlaggedAdvisory(obj["advisory"]);
    const trustTier = cleanStr(obj["trustTier"])?.toLowerCase();
    const verified =
      !flagged && (obj["verified"] === true || trustTier === "tier1" || trustTier === "verified");
    const lists = Array.isArray(obj["lists"])
      ? obj["lists"].filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : [];

    if (flagged) flaggedMints.add(mintAddr);
    else if (verified) verifiedMints.add(mintAddr);

    tokens.push({
      mint: mintAddr,
      symbol: symbol.slice(0, 32).toUpperCase(),
      name: name.slice(0, 80),
      decimals: cleanDecimals(obj["decimals"]),
      logoUrl: cleanLogo(obj["logoURI"] ?? obj["logoUrl"]),
      verified,
      flagged,
      rank: cleanRank(obj["rank"]),
      lists,
    });
  }

  return { tokens, verifiedMints, flaggedMints };
}

export interface FetchTokensXyzCatalogOptions {
  readonly apiKey: Secret | null | undefined;
  readonly fetchFn: FetchFn;
  readonly baseUrl?: string;
  readonly signal?: AbortSignal;
}

/** Fetches curated Solana tokens from Tokens.xyz v2 when configured; fails closed otherwise. */
export async function fetchTokensXyzCatalog(
  options: FetchTokensXyzCatalogOptions,
): Promise<TokensXyzCatalogResult> {
  if (options.apiKey == null) return EMPTY_TOKENS_XYZ_CATALOG;
  const controller = new AbortController();
  const signal =
    options.signal !== undefined
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal;
  const timer = globalThis.setTimeout(() => controller.abort(), CATALOG_TIMEOUT_MS);
  try {
    const base = options.baseUrl ?? TOKENS_XYZ_LISTS_URL;
    const url = `${base}?lists=${encodeURIComponent(TOKENS_XYZ_CURATED_LISTS.join(","))}`;
    const res = await options.fetchFn(url, {
      headers: {
        accept: "application/json",
        "x-api-key": options.apiKey.reveal(),
      },
      signal,
    });
    if (!res.ok) return EMPTY_TOKENS_XYZ_CATALOG;
    const body: unknown = await res.json();
    return parseTokensXyzCatalog(body);
  } catch {
    return EMPTY_TOKENS_XYZ_CATALOG;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Principled verification rule for CoinGecko Solana ecosystem tokens:
 * - Reviewed tokens are always verified (handled before calling this).
 * - Tokens flagged by a Tokens.xyz advisory are never verified.
 * - Tokens verified on Tokens.xyz curated lists are verified.
 * - Established CoinGecko coins (logo + rank <= 1500, or >= $5M cap with >= $100k 24h volume)
 *   are verified; long-tail/unranked coins remain unverified so the Verified filter stays meaningful.
 */
export function isVerifiedEcosystemCoin(input: {
  readonly mint: string;
  readonly logoUrl: string | null;
  readonly marketCapRank: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly verifiedMints?: ReadonlySet<string>;
  readonly flaggedMints?: ReadonlySet<string>;
}): boolean {
  if (input.flaggedMints?.has(input.mint)) return false;
  if (input.verifiedMints?.has(input.mint)) return true;
  if (input.logoUrl === null) return false;
  if (input.marketCapRank !== null && input.marketCapRank <= 1500) return true;
  return (
    input.marketCapUsd !== null &&
    input.marketCapUsd >= 5_000_000 &&
    input.volume24hUsd !== null &&
    input.volume24hUsd >= 100_000
  );
}
