"use client";

import { useEffect, useMemo, useState } from "react";
import {
  loadVerifiedMints,
  poolHitsToSearchItems,
  type SearchPoolHit,
  searchUnlistedPools,
  shouldFetchUnlistedPools,
} from "./pool-discovery";
import type { SearchResultItem } from "./search-index";

const DEBOUNCE_MS = 220;

export interface UsePoolDiscoveryArgs {
  readonly open: boolean;
  readonly query: string;
  readonly localTokens: readonly SearchResultItem[];
  readonly initialVerifiedMints?: readonly string[] | null;
  readonly initialPoolResults?: readonly SearchPoolHit[] | null;
  readonly fetchFn?: typeof fetch;
}

export interface PoolDiscoveryState {
  readonly verifiedMints: ReadonlySet<string>;
  readonly poolItems: readonly SearchResultItem[];
  readonly poolLoading: boolean;
}

/** Lazy verified-mints + debounced unlisted Solana pool search state for GlobalSearch. */
export function usePoolDiscovery({
  open,
  query,
  localTokens,
  initialVerifiedMints,
  initialPoolResults,
  fetchFn,
}: UsePoolDiscoveryArgs): PoolDiscoveryState {
  const [verifiedMints, setVerifiedMints] = useState<ReadonlySet<string>>(
    () => new Set(initialVerifiedMints ?? []),
  );
  const [poolHits, setPoolHits] = useState<readonly SearchPoolHit[]>(initialPoolResults ?? []);
  const [poolLoading, setPoolLoading] = useState(false);

  useEffect(() => {
    if (!open || initialVerifiedMints !== undefined) return;
    const ctrl = new AbortController();
    void loadVerifiedMints({
      ...(fetchFn ? { fetchFn } : {}),
      signal: ctrl.signal,
    }).then((set) => {
      if (!ctrl.signal.aborted && set !== null && set.size > 0) setVerifiedMints(set);
    });
    return () => ctrl.abort();
  }, [open, initialVerifiedMints, fetchFn]);

  const localCount = localTokens.length;
  const shouldSearch = open && shouldFetchUnlistedPools(query, localCount);

  useEffect(() => {
    if (initialPoolResults !== undefined) return;
    if (!shouldSearch) {
      setPoolHits([]);
      setPoolLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setPoolLoading(true);
    const timer = window.setTimeout(() => {
      void searchUnlistedPools(query, {
        ...(fetchFn ? { fetchFn } : {}),
        signal: ctrl.signal,
      })
        .then((hits) => {
          if (!ctrl.signal.aborted) setPoolHits(hits ?? []);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setPoolLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [shouldSearch, query, initialPoolResults, fetchFn]);

  const existingMints = useMemo(() => {
    const set = new Set<string>();
    for (const item of localTokens) {
      if (item.token) set.add(item.token.mint);
    }
    return set;
  }, [localTokens]);

  const poolItems = useMemo(
    () => poolHitsToSearchItems(poolHits, existingMints),
    [poolHits, existingMints],
  );

  return { verifiedMints, poolItems, poolLoading };
}
