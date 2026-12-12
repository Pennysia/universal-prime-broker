/**
 * Dynamic Solana token resolver for spot quoting across ALL 215+ Solana ecosystem tokens.
 * - Checks `REVIEWED_TOKENS` first (sync, zero network/RPC)
 * - Otherwise checks the live CoinGecko Solana platform map + reads on-chain Mint account
 *   (`decimals` @44, `isInitialized` @45 === 1, owner strictly SPL Token or Token-2022)
 * - Refuses uninitialized mints and dangerous Token-2022 extensions (PermanentDelegate,
 *   TransferHook, NonTransferable)
 * - Cached in memory (1h TTL) with single-flight deduplication; failures never cached.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";

export const TOKEN_RESOLVER_TTL_MS = 60 * 60_000;
const MAX_CACHE_ENTRIES = 500;
const SPL_MINT_MIN_BYTES = 82;
const TOKEN_2022_ACCOUNT_TYPE_OFFSET = 165;
const TOKEN_2022_TLV_START = 166;
const TOKEN_2022_MINT_TYPE = 1;

/** Token-2022 TLV extension type IDs refused for dynamic unreviewed spot tokens. */
const DANGEROUS_T22_EXTENSIONS = new Set([
  9, // NonTransferable
  12, // PermanentDelegate
  14, // TransferHook
]);

export interface ParsedMintAccount {
  readonly decimals: number;
  readonly program: "spl-token" | "token-2022";
}

/**
 * Strictly parses an on-chain SPL Token or Token-2022 Mint account.
 * Returns null if owner is not a token program, uninitialized, decimals > 18,
 * or Token-2022 carries a dangerous extension (TransferHook, PermanentDelegate, NonTransferable).
 */
export function parseSafeMintAccount(account: AccountInfo | null): ParsedMintAccount | null {
  if (account === null) return null;
  const program =
    account.owner === TOKEN_PROGRAM
      ? "spl-token"
      : account.owner === TOKEN_2022_PROGRAM
        ? "token-2022"
        : null;
  if (program === null) return null;

  const data = account.data;
  if (data.length < SPL_MINT_MIN_BYTES) return null;
  const decimals = data[44];
  const isInitialized = data[45];
  if (isInitialized !== 1 || decimals === undefined || decimals > 18) return null;

  if (program === "token-2022" && data.length > TOKEN_2022_ACCOUNT_TYPE_OFFSET) {
    if (data[TOKEN_2022_ACCOUNT_TYPE_OFFSET] !== TOKEN_2022_MINT_TYPE) return null;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = TOKEN_2022_TLV_START;
    while (offset + 4 <= data.length) {
      const extType = view.getUint16(offset, true);
      const extLen = view.getUint16(offset + 2, true);
      if (extType === 0 && extLen === 0) break; // Uninitialized padding tail
      if (DANGEROUS_T22_EXTENSIONS.has(extType)) return null;
      offset += 4 + extLen;
      if (offset > data.length) return null; // Truncated/malformed TLV
    }
  }

  return { decimals, program };
}

export interface TokenResolverDeps {
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly coingecko: Partial<Pick<CoinGeckoExtras, "solanaPlatformIndex">>;
  readonly clock: Clock;
  readonly ttlMs?: number;
}

export interface TokenResolver {
  resolve(mint: Mint): Promise<TokenInfo | null>;
}

export function createTokenResolver(deps: TokenResolverDeps): TokenResolver {
  const ttlMs = deps.ttlMs ?? TOKEN_RESOLVER_TTL_MS;
  const cache = new Map<string, { value: TokenInfo; storedAt: number }>();
  const flights = new Map<string, Promise<TokenInfo | null>>();

  async function resolveUncached(targetMint: Mint): Promise<TokenInfo | null> {
    if (deps.coingecko.solanaPlatformIndex === undefined) return null;
    const idxRes = await deps.coingecko.solanaPlatformIndex("interactive").catch(() => null);
    if (idxRes === null || !idxRes.ok) return null;
    const meta = idxRes.value.byMint.get(targetMint);
    if (meta === undefined) return null;

    let accounts: (AccountInfo | null)[];
    try {
      accounts = await deps.rpc.getMultipleAccounts([targetMint as string as Address]);
    } catch {
      return null;
    }
    const parsed = parseSafeMintAccount(accounts[0] ?? null);
    if (parsed === null) return null;

    const info: TokenInfo = {
      mint: targetMint,
      symbol: meta.symbol,
      name: meta.name,
      decimals: parsed.decimals,
      program: parsed.program,
      coingeckoId: meta.id,
      logoUrl: null,
      referencePool: null,
    };
    while (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(targetMint, { value: info, storedAt: deps.clock.now() });
    return info;
  }

  return {
    async resolve(targetMint) {
      const rev = reviewedToken(targetMint);
      if (rev !== null) return rev;

      const hit = cache.get(targetMint);
      if (hit !== undefined && deps.clock.now() - hit.storedAt < ttlMs) {
        return hit.value;
      }
      const existing = flights.get(targetMint);
      if (existing !== undefined) return existing;

      const pending = resolveUncached(targetMint).finally(() => {
        flights.delete(targetMint);
      });
      flights.set(targetMint, pending);
      return pending;
    },
  };
}
