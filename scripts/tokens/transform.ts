/**
 * The pure half of the reviewed-token generator: parse each source's answer, then cross-check
 * them into one TokenInfo. Any disagreement between sources is an error that names every
 * mismatch; nothing is guessed or filled in.
 *
 * Sources: CoinGecko `/coins/{id}` (the Solana mint, decimals and the logo), the Solana RPC
 * `getMultipleAccounts` (decimals and token program from the mint account itself) and
 * GeckoTerminal `/networks/solana/tokens/{mint}/pools` (the top pool, pinned as the
 * reference pool). Only identifiers and the logo URL are kept, never prices or volumes.
 */

import { parseWire } from "../../packages/core/src/contract/codec";
import { TokenInfoListSchema, TokenInfoSchema } from "../../packages/core/src/contract/tokens";
import { parseDecimal } from "../../packages/core/src/decimal";
import type { TokenInfo } from "../../packages/core/src/model/amount";

export const TOKEN_PROGRAMS: Readonly<Record<string, TokenInfo["program"]>> = {
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "spl-token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "token-2022",
};

/** Logos must load under the web's CSP (img-src). */
export const LOGO_HOSTS: readonly string[] = ["coin-images.coingecko.com"];

/** One token we chose to list. `mint` is pinned only when CoinGecko lists none (native SOL). */
export interface ReviewedInput {
  symbol: string;
  name: string;
  coingeckoId: string;
  mint?: string;
}

export interface CoinFacts {
  symbol: string;
  solanaMint: string | null;
  solanaDecimals: number | null;
  imageUrl: string | null;
}

export interface MintFacts {
  owner: string;
  decimals: number;
  initialized: boolean;
}

export interface PoolFacts {
  address: string;
  baseMint: string;
  quoteMint: string;
  /** 24 h volume in whole USD (rounded down); null when GeckoTerminal gives none. */
  volume24hUsd?: bigint | null;
}

export class ReviewError extends Error {
  override readonly name = "ReviewError";
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function field(value: unknown, key: string): unknown {
  return isObject(value) ? value[key] : undefined;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** CoinGecko `/coins/{id}` → the facts we use. */
export function parseCoin(json: unknown): CoinFacts {
  const symbol = str(field(json, "symbol"));
  if (symbol === null) throw new ReviewError("coin: no symbol");
  const platforms = field(json, "platforms");
  const detail = field(field(json, "detail_platforms"), "solana");
  const decimals = field(detail, "decimal_place");
  return {
    symbol,
    solanaMint: str(field(platforms, "solana")),
    solanaDecimals: typeof decimals === "number" ? decimals : null,
    imageUrl: str(field(field(json, "image"), "large")),
  };
}

/**
 * One `getMultipleAccounts` value (encoding base64) → the mint's facts. A mint account is at
 * least 82 bytes: decimals at offset 44, is_initialized at 45 (SPL Token layout, shared by
 * Token-2022 before its extensions).
 */
export function parseMintAccount(value: unknown): MintFacts {
  const owner = str(field(value, "owner"));
  const data = field(value, "data");
  if (owner === null || !Array.isArray(data) || data[1] !== "base64") {
    throw new ReviewError("mint account: missing or not base64");
  }
  const bytes = Buffer.from(str(data[0]) ?? "", "base64");
  if (bytes.length < 82) throw new ReviewError(`mint account: ${bytes.length} bytes`);
  return { owner, decimals: bytes[44] ?? -1, initialized: bytes[45] === 1 };
}

const GT_ID = /^solana_([1-9A-HJ-NP-Za-km-z]{32,44})$/;

function relatedMint(pool: unknown, side: "base_token" | "quote_token"): string | null {
  const id = str(field(field(field(field(pool, "relationships"), side), "data"), "id"));
  return id === null ? null : (GT_ID.exec(id)?.[1] ?? null);
}

/** GeckoTerminal token pools → pools in the order returned (top first). */
export function parsePools(json: unknown): PoolFacts[] {
  const data = field(json, "data");
  if (!Array.isArray(data)) throw new ReviewError("pools: no data array");
  const pools: PoolFacts[] = [];
  for (const pool of data) {
    const attributes = field(pool, "attributes");
    const address = str(field(attributes, "address"));
    const baseMint = relatedMint(pool, "base_token");
    const quoteMint = relatedMint(pool, "quote_token");
    const volume = str(field(field(attributes, "volume_usd"), "h24"));
    const parsed = volume === null ? null : parseDecimal(volume, 0, "truncate");
    const volume24hUsd = parsed?.ok === true ? parsed.value : null;
    if (address !== null && baseMint !== null && quoteMint !== null) {
      pools.push({ address, baseMint, quoteMint, volume24hUsd });
    }
  }
  return pools;
}

function logo(url: string | null): string | null {
  if (url === null || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  return parsed.protocol === "https:" && LOGO_HOSTS.includes(parsed.hostname) ? url : null;
}

/** The mint we list: CoinGecko's, or the pinned one; both present must agree. */
export function mintFor(input: ReviewedInput, coin: CoinFacts): string {
  if (input.mint !== undefined && coin.solanaMint !== null && input.mint !== coin.solanaMint) {
    throw new ReviewError(`${input.symbol}: pinned mint ≠ CoinGecko's ${coin.solanaMint}`);
  }
  const mint = coin.solanaMint ?? input.mint;
  if (mint === undefined) throw new ReviewError(`${input.symbol}: CoinGecko lists no Solana mint`);
  return mint;
}

/** Cross-checks the sources into one TokenInfo; throws listing every disagreement. */
export function reviewToken(
  input: ReviewedInput,
  coin: CoinFacts,
  account: MintFacts,
  pools: readonly PoolFacts[],
): TokenInfo {
  const mint = mintFor(input, coin);
  const problems: string[] = [];
  if (coin.symbol.toUpperCase() !== input.symbol.toUpperCase()) {
    problems.push(`CoinGecko symbol ${coin.symbol}`);
  }
  const program = TOKEN_PROGRAMS[account.owner];
  if (program === undefined) problems.push(`mint owned by ${account.owner}`);
  if (!account.initialized) problems.push("mint not initialized");
  if (coin.solanaDecimals !== null && coin.solanaDecimals !== account.decimals) {
    problems.push(`decimals: CoinGecko ${coin.solanaDecimals}, chain ${account.decimals}`);
  }
  // The pool that trades most, not the first GeckoTerminal lists: its listing favours reported
  // reserves, and on 2026-12-11 it led SOL and USDC with quiet pools claiming billions.
  const pool = pools
    .filter((p) => p.baseMint === mint || p.quoteMint === mint)
    .reduce<PoolFacts | undefined>(
      (best, p) =>
        best === undefined || (p.volume24hUsd ?? -1n) > (best.volume24hUsd ?? -1n) ? p : best,
      undefined,
    );
  if (pool === undefined) problems.push("no GeckoTerminal pool contains the mint");
  if (problems.length > 0 || program === undefined || pool === undefined) {
    throw new ReviewError(`${input.symbol} (${mint}): ${problems.join("; ")}`);
  }
  const token = {
    mint,
    symbol: input.symbol,
    name: input.name,
    decimals: account.decimals,
    program,
    coingeckoId: input.coingeckoId,
    logoUrl: logo(coin.imageUrl),
    referencePool: pool.address,
  };
  const parsed = parseWire(TokenInfoSchema, token);
  if (!parsed.ok) throw new ReviewError(`${input.symbol}: ${parsed.issues.join("; ")}`);
  return parsed.value;
}

/** The whole list, checked as the loader will read it (no mint twice). */
export function reviewedList(tokens: readonly TokenInfo[]): TokenInfo[] {
  const parsed = parseWire(TokenInfoListSchema, tokens);
  if (!parsed.ok) throw new ReviewError(`list: ${parsed.issues.join("; ")}`);
  return parsed.value;
}
