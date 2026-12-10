/**
 * The Shop price service (design 4.1, 4.3): USD prices by mint for "vs market", in the
 * interactive budget class. Stale-while-revalidate per mint: fresh for 30 s (60 s keyless),
 * served stale up to 5 min while one background refresh runs, then refetched before answering.
 * All the mints a request needs go in as few calls as the plan allows (both mints in one call
 * with a key). A mint CoinGecko's aggregate does not price falls back to GeckoTerminal's
 * on-chain price, whose source is recorded on the value. Unknown is null, never 0; a failed
 * call is never cached.
 */
import type { Mint, Price } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { Clock, Logger } from "@upb/core/model/runtime";
import { createTtlCache } from "./cache";
import type { CgCall } from "./call";
import { fetchOnchainPrices } from "./endpoints/onchain-price";
import { fetchSimplePrices } from "./endpoints/simple-price";
import { SHOP_FRESH_MS, SHOP_STALE_MS } from "./plan";
import type { PlanProfile } from "./types";

export type ShopPrices = ReadonlyMap<Mint, Observed<Price> | null>;

export interface PriceService {
  prices(mints: readonly Mint[]): Promise<ShopPrices>;
}

export interface PriceServiceDeps {
  call: CgCall;
  clock: Clock;
  log: Logger;
  /** The resolved plan, or null while unresolved. */
  profile(): PlanProfile | null;
}

export function createPriceService(deps: PriceServiceDeps): PriceService {
  // null = "neither source prices this mint" (cached like a value, so we do not hammer).
  const cache = createTtlCache<Observed<Price> | null>(deps.clock, 2_000);
  const inFlight = new Map<Mint, Promise<void>>();

  const fetchNow = async (profile: PlanProfile, mints: Mint[]): Promise<void> => {
    const simple = await fetchSimplePrices(
      deps.call,
      mints,
      profile.maxAddressesPerPriceCall,
      "interactive",
    );
    const found = new Map<Mint, Observed<Price>>();
    const failed = new Set<Mint>(simple.ok ? simple.value.failed : mints);
    if (simple.ok) for (const [m, p] of simple.value.prices) found.set(m, p);
    const missing = mints.filter((m) => !found.has(m) && !failed.has(m));
    if (missing.length > 0) {
      const onchain = await fetchOnchainPrices(deps.call, missing, "interactive");
      if (onchain.ok) {
        for (const [m, p] of onchain.value.prices) found.set(m, p);
        for (const m of onchain.value.failed) failed.add(m);
      } else {
        for (const m of missing) failed.add(m);
      }
    }
    for (const m of mints) {
      if (found.has(m)) cache.set(m, found.get(m) ?? null, SHOP_STALE_MS);
      else if (!failed.has(m)) cache.set(m, null, SHOP_STALE_MS);
    }
    if (failed.size > 0) deps.log.warn("coingecko.price_failed", { mints: failed.size });
  };

  /** One refresh per mint at a time; mints not yet in flight share one fetch. */
  const refresh = (profile: PlanProfile, mints: Mint[]): Promise<void> => {
    const waiting: Promise<void>[] = [];
    const start: Mint[] = [];
    for (const m of mints) {
      const running = inFlight.get(m);
      if (running !== undefined) waiting.push(running);
      else start.push(m);
    }
    if (start.length > 0) {
      const job = fetchNow(profile, start).finally(() => {
        for (const m of start) if (inFlight.get(m) === job) inFlight.delete(m);
      });
      for (const m of start) inFlight.set(m, job);
      waiting.push(job);
    }
    return Promise.all(waiting).then(() => undefined);
  };

  return {
    async prices(mints) {
      const unique = [...new Set(mints)];
      const profile = deps.profile();
      const out = new Map<Mint, Observed<Price> | null>();
      if (profile === null) {
        for (const m of unique) out.set(m, null);
        return out;
      }
      const fresh = SHOP_FRESH_MS[profile.id];
      const now = deps.clock.now();
      const blocking: Mint[] = [];
      const background: Mint[] = [];
      for (const m of unique) {
        const entry = cache.entry(m);
        if (entry === undefined) blocking.push(m);
        else if (now - entry.storedAt >= fresh) background.push(m);
      }
      if (background.length > 0) void refresh(profile, background);
      if (blocking.length > 0) await refresh(profile, blocking);
      for (const m of unique) out.set(m, cache.get(m) ?? null);
      return out;
    },
  };
}
