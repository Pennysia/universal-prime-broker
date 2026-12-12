/**
 * New-token discovery feed normalizing newly created Solana pools (GeckoTerminal new_pools,
 * optional tokens.xyz advisory enrichment, and optional on-chain safety enricher).
 * Memory-only SWR cache (evicts <= 24 h; zero disk storage). Runs `evaluateTokenGates` on
 * every token and fails closed on upstream errors.
 */
import type { Mint, UnixMs } from "@upb/core/model/amount";
import type { SourceRef } from "@upb/core/model/observed";
import type { Clock, FetchFn, Logger, Secret } from "@upb/core/model/runtime";
import type { SwrCache, SwrCacheFactory } from "../../module";
import {
  type AdvisoryStatus,
  evaluateTokenGates,
  type Token2022ExtensionInfo,
  type TokenGateEvaluation,
  type TokenGateThresholds,
} from "./gates";
import { fetchTokensXyzAdvisories, parseGeckoNewPools } from "./parse";

export const GECKOTERMINAL_NEW_POOLS_URL =
  "https://api.geckoterminal.com/api/v2/networks/solana/new_pools?include=base_token,dex";
export const TOKENS_XYZ_VARIANTS_URL = "https://api.tokens.xyz/v2/variants";
export const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1_000;

const DEFAULT_FRESH_MS = 30_000;
const DEFAULT_STALE_MS = 5 * 60_000;
const FEED_SOURCE: SourceRef = { id: "geckoterminal", endpoint: "GT solana new_pools" };

export interface TokenSafetyMetadata {
  readonly program?: "spl-token" | "token-2022" | "unknown";
  readonly mintAuthority?: string | null | undefined;
  readonly freezeAuthority?: string | null | undefined;
  readonly extensions?: Token2022ExtensionInfo | null | undefined;
  readonly holders?: number | null;
  readonly liquidityUsd?: number | null;
  readonly top10HoldersPct?: number | null;
}

export interface LaunchpadToken {
  readonly mint: Mint;
  readonly symbol: string;
  readonly name: string;
  readonly poolAddress: string;
  readonly dex: string | null;
  readonly program: "spl-token" | "token-2022" | "unknown";
  readonly priceUsd: string | null;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly fdvUsd: number | null;
  readonly holders: number | null;
  readonly top10HoldersPct: number | null;
  readonly mintAuthority: string | null | undefined;
  readonly freezeAuthority: string | null | undefined;
  readonly extensions: Token2022ExtensionInfo | null | undefined;
  readonly advisoryStatus: AdvisoryStatus | null;
  readonly createdAt: UnixMs | null;
  readonly observedAt: UnixMs;
  readonly fetchedAt: UnixMs;
  readonly source: SourceRef;
  readonly gates: TokenGateEvaluation;
}

export type FeedErrorReason = "upstream_unavailable" | "rate_limited" | "bad_response";

export type FeedResult<T> =
  | {
      readonly ok: true;
      readonly value: T;
      readonly observedAt: UnixMs;
      readonly source: SourceRef;
    }
  | { readonly ok: false; readonly reason: FeedErrorReason };

export interface NewTokenFeedOptions {
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly log?: Logger;
  readonly cache?: SwrCacheFactory;
  readonly newPoolsUrl?: string;
  readonly tokensXyzApiKey?: Secret | null;
  readonly tokensXyzUrl?: string;
  readonly enricher?: (
    mints: readonly Mint[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<Mint, TokenSafetyMetadata>>;
  readonly thresholds?: Partial<TokenGateThresholds>;
  readonly freshMs?: number;
  readonly staleMs?: number;
}

class FeedLoadError extends Error {
  readonly reason: FeedErrorReason;
  constructor(reason: FeedErrorReason) {
    super(reason);
    this.reason = reason;
  }
}

function createLocalSwrCache<V>(clock: Clock, freshMs: number, staleMs: number): SwrCache<V> {
  const maxAge = Math.min(MAX_CACHE_AGE_MS, freshMs + staleMs);
  const store = new Map<string, { value: V; storedAt: number }>();
  const flights = new Map<string, Promise<V>>();
  return {
    async get(key, load) {
      const hit = store.get(key);
      const now = clock.now();
      if (hit !== undefined && now - hit.storedAt < maxAge) {
        if (now - hit.storedAt >= freshMs && !flights.has(key)) {
          const refresh = load(new AbortController().signal)
            .then((value) => {
              store.set(key, { value, storedAt: clock.now() });
              return value;
            })
            .catch(() => hit.value)
            .finally(() => flights.delete(key));
          flights.set(key, refresh);
        }
        return hit.value;
      }
      store.delete(key);
      const pending = flights.get(key);
      if (pending !== undefined) return pending;
      const run = load(new AbortController().signal)
        .then((value) => {
          store.set(key, { value, storedAt: clock.now() });
          return value;
        })
        .finally(() => flights.delete(key));
      flights.set(key, run);
      return run;
    },
    peek(key) {
      const hit = store.get(key);
      return hit === undefined || clock.now() - hit.storedAt >= maxAge ? undefined : hit.value;
    },
    delete(key) {
      store.delete(key);
      flights.delete(key);
    },
  };
}

interface CachedSnapshot {
  readonly tokens: readonly LaunchpadToken[];
  readonly observedAt: UnixMs;
}

export class NewTokenFeed {
  private readonly cache: SwrCache<CachedSnapshot>;
  private readonly options: NewTokenFeedOptions;

  constructor(options: NewTokenFeedOptions) {
    this.options = options;
    const freshMs = Math.max(
      1_000,
      Math.min(options.freshMs ?? DEFAULT_FRESH_MS, MAX_CACHE_AGE_MS),
    );
    const staleMs = Math.max(
      0,
      Math.min(options.staleMs ?? DEFAULT_STALE_MS, MAX_CACHE_AGE_MS - freshMs),
    );
    this.cache =
      options.cache !== undefined
        ? options.cache.create<CachedSnapshot>("launchpad-new-tokens", {
            freshMs,
            staleMs,
            maxEntries: 4,
          })
        : createLocalSwrCache<CachedSnapshot>(options.clock, freshMs, staleMs);
  }

  private async loadSnapshot(signal: AbortSignal): Promise<CachedSnapshot> {
    const url = this.options.newPoolsUrl ?? GECKOTERMINAL_NEW_POOLS_URL;
    let res: Response;
    try {
      res = await this.options.fetchFn(url, { headers: { accept: "application/json" }, signal });
    } catch {
      throw new FeedLoadError("upstream_unavailable");
    }
    if (res.status === 429) throw new FeedLoadError("rate_limited");
    if (!res.ok) throw new FeedLoadError("upstream_unavailable");

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new FeedLoadError("bad_response");
    }
    const rows = parseGeckoNewPools(body);
    if (rows === null) throw new FeedLoadError("bad_response");

    const now = this.options.clock.now();
    const mints = rows.map((r) => r.mint);

    let metadata = new Map<Mint, TokenSafetyMetadata>();
    if (this.options.enricher !== undefined && mints.length > 0) {
      try {
        metadata = new Map(await this.options.enricher(mints, signal));
      } catch {
        this.options.log?.warn("upstream.launchpad_enricher_failed");
      }
    }

    let advisories = new Map<Mint, AdvisoryStatus>();
    if (this.options.tokensXyzApiKey != null && mints.length > 0) {
      try {
        advisories = await fetchTokensXyzAdvisories(mints, {
          fetchFn: this.options.fetchFn,
          apiKey: this.options.tokensXyzApiKey,
          baseUrl: this.options.tokensXyzUrl ?? TOKENS_XYZ_VARIANTS_URL,
          signal,
        });
      } catch {
        this.options.log?.warn("upstream.tokens_xyz_failed");
      }
    }

    const tokens: LaunchpadToken[] = rows.map((row) => {
      const meta = metadata.get(row.mint);
      const program = meta?.program ?? "unknown";
      const mintAuthority = meta?.mintAuthority;
      const freezeAuthority = meta?.freezeAuthority;
      const extensions = meta?.extensions;
      const holders = meta?.holders ?? null;
      const liquidityUsd = row.liquidityUsd ?? meta?.liquidityUsd ?? null;
      const top10HoldersPct = meta?.top10HoldersPct ?? null;
      const advisoryStatus = advisories.get(row.mint) ?? null;

      const gates = evaluateTokenGates(
        {
          mint: row.mint,
          symbol: row.symbol,
          name: row.name,
          program,
          mintAuthority,
          freezeAuthority,
          extensions,
          liquidityUsd,
          top10HoldersPct,
          advisoryStatus,
        },
        this.options.thresholds,
      );

      return {
        mint: row.mint,
        symbol: row.symbol,
        name: row.name,
        poolAddress: row.poolAddress,
        dex: row.dex,
        program,
        priceUsd: row.priceUsd,
        liquidityUsd,
        volume24hUsd: row.volume24hUsd,
        fdvUsd: row.fdvUsd,
        holders,
        top10HoldersPct,
        mintAuthority,
        freezeAuthority,
        extensions,
        advisoryStatus,
        createdAt: row.createdAt,
        observedAt: now,
        fetchedAt: now,
        source: FEED_SOURCE,
        gates,
      };
    });

    return { tokens, observedAt: now };
  }

  async list(signal: AbortSignal): Promise<FeedResult<readonly LaunchpadToken[]>> {
    try {
      const snap = await this.cache.get("solana:new_pools", (cacheSignal) => {
        return this.loadSnapshot(AbortSignal.any([signal, cacheSignal]));
      });
      return { ok: true, value: snap.tokens, observedAt: snap.observedAt, source: FEED_SOURCE };
    } catch (err) {
      const reason = err instanceof FeedLoadError ? err.reason : "upstream_unavailable";
      return { ok: false, reason };
    }
  }

  async getByMint(mint: Mint, signal: AbortSignal): Promise<FeedResult<LaunchpadToken | null>> {
    const all = await this.list(signal);
    if (!all.ok) return all;
    const found = all.value.find((t) => t.mint === mint) ?? null;
    return { ok: true, value: found, observedAt: all.observedAt, source: all.source };
  }
}
