/**
 * Coalescing micro-batch `getMultipleAccounts` reader shared across direct on-chain Solana
 * liquidity providers. Coalesces simultaneous account reads within the same microtask tick into
 * single batched RPC calls (max 100 keys/chunk) with a short in-memory TTL (`2_500 ms`) so
 * quoting 22 direct venues uses minimal RPC credits without serving stale on-chain state.
 */
import type { Address } from "@solana/kit";
import type { Clock } from "@upb/core/model/runtime";
import type { AccountInfo, Rpc } from "@upb/solana/types";

const MAX_RPC_CHUNK = 100;
const DEFAULT_TTL_MS = 2_500;
const MAX_CACHE_ENTRIES = 1_024;

interface CacheEntry {
  readonly account: AccountInfo | null;
  readonly storedAt: number;
}

interface PendingBatch {
  readonly addresses: Set<Address>;
  readonly waiters: Array<{
    readonly requested: readonly Address[];
    readonly resolve: (accounts: (AccountInfo | null)[]) => void;
    readonly reject: (err: unknown) => void;
  }>;
}

export interface DirectRpcReader {
  getMultipleAccounts(
    addresses: readonly Address[],
    signal?: AbortSignal,
    opts?: { bypassCache?: boolean },
  ): Promise<(AccountInfo | null)[]>;
}

const SHARED_BY_RPC = new WeakMap<object, DirectRpcReader>();

export function createDirectRpcReader(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  clock: Clock,
  ttlMs: number = DEFAULT_TTL_MS,
): DirectRpcReader {
  const cache = new Map<Address, CacheEntry>();
  let pending: PendingBatch | null = null;

  function prune(): void {
    if (cache.size <= MAX_CACHE_ENTRIES) return;
    const now = clock.now();
    for (const [key, entry] of cache) {
      if (now - entry.storedAt >= ttlMs) cache.delete(key);
    }
    while (cache.size > MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  async function fetchFresh(addrs: readonly Address[]): Promise<Map<Address, AccountInfo | null>> {
    const out = new Map<Address, AccountInfo | null>();
    for (let i = 0; i < addrs.length; i += MAX_RPC_CHUNK) {
      const chunk = addrs.slice(i, i + MAX_RPC_CHUNK);
      const res = await rpc.getMultipleAccounts(chunk);
      const now = clock.now();
      for (let j = 0; j < chunk.length; j += 1) {
        const addr = chunk[j];
        if (addr === undefined) continue;
        const acc = res[j] ?? null;
        out.set(addr, acc);
        cache.set(addr, { account: acc, storedAt: now });
      }
    }
    prune();
    return out;
  }

  function flushPending(): void {
    const batch = pending;
    pending = null;
    if (batch === null) return;
    const unique = [...batch.addresses];
    fetchFresh(unique).then(
      (fetched) => {
        for (const w of batch.waiters) {
          w.resolve(w.requested.map((a) => fetched.get(a) ?? null));
        }
      },
      (err) => {
        for (const w of batch.waiters) w.reject(err);
      },
    );
  }

  return {
    async getMultipleAccounts(addresses, signal, opts): Promise<(AccountInfo | null)[]> {
      if (signal?.aborted) throw new Error("aborted");
      if (addresses.length === 0) return [];
      const now = clock.now();
      const bypass = opts?.bypassCache === true;

      if (bypass) {
        const unique = [...new Set(addresses)];
        const fetched = await fetchFresh(unique);
        if (signal?.aborted) throw new Error("aborted");
        return addresses.map((a) => fetched.get(a) ?? null);
      }

      const missing: Address[] = [];
      const result: (AccountInfo | null | undefined)[] = new Array(addresses.length);
      for (let i = 0; i < addresses.length; i += 1) {
        const addr = addresses[i];
        if (addr === undefined) continue;
        const hit = cache.get(addr);
        if (hit !== undefined && now - hit.storedAt < ttlMs) {
          result[i] = hit.account;
        } else {
          missing.push(addr);
        }
      }
      if (missing.length === 0) return result as (AccountInfo | null)[];

      const fetchedMissing = await new Promise<(AccountInfo | null)[]>((resolve, reject) => {
        if (pending === null) {
          pending = { addresses: new Set<Address>(), waiters: [] };
          queueMicrotask(flushPending);
        }
        for (const a of missing) pending.addresses.add(a);
        pending.waiters.push({ requested: missing, resolve, reject });
      });
      if (signal?.aborted) throw new Error("aborted");

      let cursor = 0;
      for (let i = 0; i < addresses.length; i += 1) {
        if (result[i] === undefined) {
          result[i] = fetchedMissing[cursor] ?? null;
          cursor += 1;
        }
      }
      return result as (AccountInfo | null)[];
    },
  };
}

/** Returns one shared coalescing reader per `Rpc` instance so concurrent direct providers batch. */
export function sharedDirectRpcReader(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  clock: Clock,
): DirectRpcReader {
  const existing = SHARED_BY_RPC.get(rpc);
  if (existing !== undefined) return existing;
  const created = createDirectRpcReader(rpc, clock);
  SHARED_BY_RPC.set(rpc, created);
  return created;
}
