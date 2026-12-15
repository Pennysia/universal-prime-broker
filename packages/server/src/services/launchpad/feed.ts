/**
 * New-token discovery feed normalizing newly created Solana pools via `cg.solanaNewPools()`
 * (routing Analyst/Pro keys through `pro-api.coingecko.com` with shared budget & circuit-breaker
 * accounting, plus optional tokens.xyz advisory enrichment and on-chain safety enricher).
 * Memory-only SWR cache (evicts <= 24 h; zero disk storage). Fails closed on upstream errors.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CgFailure, CoinGecko } from "@upb/coingecko/types";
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
import {
  createLocalSwrCache,
  fetchGeckoNewPoolsFallback,
  fetchTokensXyzAdvisories,
  type ParsedPoolRow,
} from "./parse";

export const GECKOTERMINAL_NEW_POOLS_URL =
  "https://api.geckoterminal.com/api/v2/networks/solana/new_pools?include=base_token,dex";
export const TOKENS_XYZ_VARIANTS_URL = "https://api.tokens.xyz/v2/variants";
export const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1_000;

const DEFAULT_FRESH_MS = 30_000;
const DEFAULT_STALE_MS = 5 * 60_000;
const GT_FEED_SOURCE: SourceRef = { id: "geckoterminal", endpoint: "GT solana new_pools" };
const CG_FEED_SOURCE: SourceRef = { id: "coingecko", endpoint: "CG solana/new_pools" };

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

export type LaunchpadCoinGecko = Partial<Pick<CoinGecko, "plan">> &
  Partial<Pick<CoinGeckoExtras, "solanaNewPools">>;

export interface NewTokenFeedOptions {
  readonly coingecko?: LaunchpadCoinGecko;
  readonly fetchFn?: FetchFn;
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

function mapCgFailure(reason: CgFailure): FeedErrorReason {
  if (reason === "rate_limited" || reason === "budget") return "rate_limited";
  if (reason === "bad_response") return "bad_response";
  return "upstream_unavailable";
}

function resolveCgSource(cg: LaunchpadCoinGecko): SourceRef {
  const state = cg.plan?.();
  if (
    state?.state === "resolved" &&
    (state.profile.id === "analyst" || state.profile.id === "demo")
  ) {
    return CG_FEED_SOURCE;
  }
  return GT_FEED_SOURCE;
}

interface CachedSnapshot {
  readonly tokens: readonly LaunchpadToken[];
  readonly observedAt: UnixMs;
  readonly source: SourceRef;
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
        : createLocalSwrCache<CachedSnapshot>(options.clock, freshMs, staleMs, MAX_CACHE_AGE_MS);
  }

  private async fetchRawPools(
    signal: AbortSignal,
  ): Promise<{ readonly rows: readonly ParsedPoolRow[]; readonly source: SourceRef }> {
    const cg = this.options.coingecko;
    if (cg?.solanaNewPools !== undefined) {
      const res = await cg.solanaNewPools("interactive");
      if (!res.ok) throw new FeedLoadError(mapCgFailure(res.reason));
      return { rows: res.value, source: resolveCgSource(cg) };
    }
    if (this.options.fetchFn === undefined) throw new FeedLoadError("upstream_unavailable");
    const url = this.options.newPoolsUrl ?? GECKOTERMINAL_NEW_POOLS_URL;
    const fallback = await fetchGeckoNewPoolsFallback(this.options.fetchFn, url, signal);
    if (!fallback.ok) throw new FeedLoadError(fallback.reason);
    return { rows: fallback.rows, source: GT_FEED_SOURCE };
  }

  private async loadSnapshot(signal: AbortSignal): Promise<CachedSnapshot> {
    const { rows, source } = await this.fetchRawPools(signal);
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
    if (
      this.options.tokensXyzApiKey != null &&
      this.options.fetchFn !== undefined &&
      mints.length > 0
    ) {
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
      const liquidityUsd = row.liquidityUsd ?? meta?.liquidityUsd ?? null;
      const top10HoldersPct = meta?.top10HoldersPct ?? null;
      const advisoryStatus = advisories.get(row.mint) ?? null;
      const gates = evaluateTokenGates(
        {
          mint: row.mint,
          symbol: row.symbol,
          name: row.name,
          program,
          mintAuthority: meta?.mintAuthority,
          freezeAuthority: meta?.freezeAuthority,
          extensions: meta?.extensions,
          liquidityUsd,
          top10HoldersPct,
          advisoryStatus,
        },
        this.options.thresholds,
      );
      return {
        ...row,
        program,
        liquidityUsd,
        holders: meta?.holders ?? null,
        top10HoldersPct,
        mintAuthority: meta?.mintAuthority,
        freezeAuthority: meta?.freezeAuthority,
        extensions: meta?.extensions,
        advisoryStatus,
        observedAt: now,
        fetchedAt: now,
        source,
        gates,
      };
    });

    return { tokens, observedAt: now, source };
  }

  async list(signal: AbortSignal): Promise<FeedResult<readonly LaunchpadToken[]>> {
    try {
      const snap = await this.cache.get("solana:new_pools", (cacheSignal) =>
        this.loadSnapshot(AbortSignal.any([signal, cacheSignal])),
      );
      return { ok: true, value: snap.tokens, observedAt: snap.observedAt, source: snap.source };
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
