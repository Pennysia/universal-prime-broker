/**
 * Keyless direct on-chain Solana provider factory and registry entries for all 22 direct
 * liquidity venues (CPMM, AMM v4, CLMM, DLMM, DAMM v1/v2, DBC, LaunchLab, pump.fun, PumpSwap,
 * PancakeSwap, Byreal, Saber, Sanctum, Sanctum Infinity, Manifest, Archer, Deriverse, DOOAR V2,
 * MetaDAO, Omnipair). All 22 share one coalescing RPC reader per `Rpc` instance.
 */
import type { Address } from "@solana/kit";
import { unixMs, type Wallet } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import {
  DOOAR_PROGRAM,
  METADAO_AMM_PROGRAM,
  METEORA_DAMM_V1_PROGRAM,
  OMNIPAIR_PROGRAM,
  PUMPFUN_PROGRAM,
} from "@upb/solana/amm/bonding";
import { ORCA_WHIRLPOOL_PROGRAM, RAYDIUM_CLMM_PROGRAM } from "@upb/solana/amm/clmm";
import { BYREAL_CLMM_PROGRAM, PANCAKESWAP_CLMM_PROGRAM } from "@upb/solana/amm/clmm-extra";
import {
  METEORA_DAMM_V2_PROGRAM,
  PUMPSWAP_PROGRAM,
  RAYDIUM_AMM_V4_PROGRAM,
  RAYDIUM_CPMM_PROGRAM,
} from "@upb/solana/amm/cpmm";
import { METEORA_DBC_PROGRAM, METEORA_DLMM_PROGRAM } from "@upb/solana/amm/dlmm";
import { MANIFEST_PROGRAM, RAYDIUM_LAUNCHLAB_PROGRAM } from "@upb/solana/amm/orderbook";
import { findAmmRule } from "@upb/solana/amm/registry";
import { SABER_PROGRAM, SANCTUM_INFINITY_PROGRAM } from "@upb/solana/amm/stableswap";
import {
  ARCHER_PROGRAM,
  DERIVERSE_PROGRAM,
  SPL_STAKE_POOL_PROGRAM,
} from "@upb/solana/amm/stake-clob";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import type { ProviderEntry } from "../registry";
import { routeHash } from "../route";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { buildDirectSwap, type DirectPayload } from "./build";
import { evaluateDirectVenue } from "./evaluate";
import type { DirectPoolSpec, DirectVenueProviderId } from "./pools-directory";
import { sharedDirectRpcReader } from "./rpc-cache";

export const DIRECT_OFFER_TTL_MS = 15_000;

/** Direct venues with implemented on-chain swap instruction builders. */
const EXECUTABLE_DIRECT_VENUES: ReadonlySet<DirectVenueProviderId> = new Set([
  "raydium_cpmm",
  "raydium_amm",
  "saber",
  "sanctum",
]);

export const DIRECT_VENUE_PROGRAMS: Readonly<Record<DirectVenueProviderId, Address>> =
  Object.freeze({
    raydium_cpmm: RAYDIUM_CPMM_PROGRAM,
    raydium_amm: RAYDIUM_AMM_V4_PROGRAM,
    raydium_clmm: RAYDIUM_CLMM_PROGRAM,
    orca: ORCA_WHIRLPOOL_PROGRAM,
    meteora_dlmm: METEORA_DLMM_PROGRAM,
    meteora_damm_v2: METEORA_DAMM_V2_PROGRAM,
    meteora_damm_v1: METEORA_DAMM_V1_PROGRAM,
    meteora_dbc: METEORA_DBC_PROGRAM,
    pumpswap: PUMPSWAP_PROGRAM,
    pumpfun: PUMPFUN_PROGRAM,
    launchlab: RAYDIUM_LAUNCHLAB_PROGRAM,
    pancakeswap: PANCAKESWAP_CLMM_PROGRAM,
    byreal: BYREAL_CLMM_PROGRAM,
    saber: SABER_PROGRAM,
    sanctum: SPL_STAKE_POOL_PROGRAM,
    sanctum_infinity: SANCTUM_INFINITY_PROGRAM,
    manifest: MANIFEST_PROGRAM,
    archer: ARCHER_PROGRAM,
    deriverse: DERIVERSE_PROGRAM,
    dooar: DOOAR_PROGRAM,
    metadao: METADAO_AMM_PROGRAM,
    omnipair: OMNIPAIR_PROGRAM,
  });

export const DIRECT_VENUE_IDS: readonly DirectVenueProviderId[] = Object.freeze(
  Object.keys(DIRECT_VENUE_PROGRAMS) as DirectVenueProviderId[],
);

export function rulesForDirectVenue(venue: DirectVenueProviderId): readonly SwapProgramRule[] {
  const rule = findAmmRule(DIRECT_VENUE_PROGRAMS[venue]);
  if (rule === null) throw new Error(`direct: missing SwapProgramRule for ${venue}`);
  return Object.freeze([rule]);
}

export interface DirectProviderOptions {
  readonly id: DirectVenueProviderId;
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly clock: Clock;
  readonly pools?: readonly DirectPoolSpec[];
  readonly rules?: readonly SwapProgramRule[];
}

export function createDirectVenueProvider(options: DirectProviderOptions): Provider {
  const { id } = options;
  const reader = sharedDirectRpcReader(options.rpc, options.clock);

  return {
    id,
    kind: "amm",
    needsKey: false,
    needsWallet: false,
    rules: options.rules ?? rulesForDirectVenue(id),
    async quote(request, ctx: ProviderContext): Promise<QuoteResult> {
      // Skip RPC reads for quote-only / unimplemented direct venues in production routing.
      if (options.pools === undefined && !EXECUTABLE_DIRECT_VENUES.has(id)) {
        return { ok: false, status: "no_route" };
      }
      const fetched = await evaluateDirectVenue(id, reader, request, ctx.signal, options.pools);
      if (!fetched.ok) return fetched;
      // Never emit an offer whose direct swap instruction builder is not yet implemented.
      const executable = fetched.evaluations.filter((e) => e.buildData.kind !== "quote_only");
      if (executable.length === 0) return { ok: false, status: "no_route" };

      const best = executable.reduce((a, b) => (b.out > a.out ? b : a));
      const now = ctx.clock.now();
      const payload: DirectPayload = {
        provider: id,
        poolAddress: best.poolAddress,
        request,
        shownOut: best.out,
      };
      return {
        ok: true,
        quote: {
          provider: id,
          out: best.out,
          providerMin: best.minOut,
          route: [
            {
              venue: best.label,
              inMint: request.sell,
              outMint: request.buy,
              shareBps: 10_000,
            },
          ],
          fees: [],
          providerImpactPct: Number(best.priceImpactBps) / 100,
          quotedAt: now,
          expiresAt: unixMs(now + DIRECT_OFFER_TTL_MS),
          routeHash: routeHash(id, [best.poolAddress, request.sell, request.buy]),
          payload,
        },
      };
    },
    async build(quoted, taker: Wallet, ctx: ProviderContext): Promise<BuildResult> {
      return buildDirectSwap(id, quoted.payload, taker, reader, ctx, options.pools);
    },
  };
}

export const DIRECT_PROVIDER_ENTRIES: readonly ProviderEntry[] = Object.freeze(
  DIRECT_VENUE_IDS.map(
    (id): ProviderEntry => ({
      id,
      key: "none",
      create: (_cred, deps) =>
        createDirectVenueProvider({
          id,
          rpc: deps.rpc,
          clock: deps.clock,
        }),
    }),
  ),
);
