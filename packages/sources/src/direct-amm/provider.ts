/**
 * Direct on-chain Solana AMM provider (`id: "direct_amm"`, `kind: "amm"`, keyless):
 * quotes Raydium CPMM and Saber StableSwap directly from live Solana RPC account state
 * (`getMultipleAccounts`) using exact bigint invariant math and builds direct swap instructions
 * with zero external HTTP APIs. Fails closed on any RPC error, missing account, or paused pool.
 */
import { type Address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { type Raw, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { buildRaydiumCpmmSwapIx } from "@upb/solana/amm/cpmm";
import { DIRECT_AMM_RULES } from "@upb/solana/amm/registry";
import { buildSaberSwapIx, SABER_PROGRAM } from "@upb/solana/amm/stableswap";
import type { Ix, Rpc, SwapProgramRule } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import { routeHash } from "../route";
import type { BuildResult, Provider, ProviderContext, QuoteResult } from "../types";
import { fetchEvaluatedPools } from "./evaluate";
import { DIRECT_AMM_POOLS, type DirectAmmPoolSpec, findDirectPools } from "./pools";

export const OFFER_TTL_MS = 15_000;

export interface DirectAmmOptions {
  readonly rpc: Pick<Rpc, "getMultipleAccounts">;
  readonly rules?: readonly SwapProgramRule[];
  readonly pools?: readonly DirectAmmPoolSpec[];
}

interface DirectAmmPayload {
  readonly provider: "direct_amm";
  readonly poolAddress: Address;
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

function isPayload(value: unknown): value is DirectAmmPayload {
  const v = value as Partial<DirectAmmPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === "direct_amm" &&
    typeof v.poolAddress === "string" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

export function createDirectAmmProvider(options: DirectAmmOptions): Provider {
  const pools = options.pools ?? DIRECT_AMM_POOLS;

  return {
    id: "direct_amm",
    kind: "amm",
    needsKey: false,
    needsWallet: false,
    rules: options.rules ?? DIRECT_AMM_RULES,
    async quote(request, ctx: ProviderContext): Promise<QuoteResult> {
      const candidates = findDirectPools(request.sell, request.buy, pools);
      if (candidates.length === 0) return { ok: false, status: "no_route" };

      const fetched = await fetchEvaluatedPools(options.rpc, candidates, request, ctx.signal);
      if (!fetched.ok) return fetched;
      if (fetched.evaluated.length === 0) return { ok: false, status: "no_route" };

      const best = fetched.evaluated.reduce((a, b) => (b.out > a.out ? b : a));
      const now = ctx.clock.now();
      const payload: DirectAmmPayload = {
        provider: "direct_amm",
        poolAddress: best.decoded.spec.poolAddress,
        request,
        shownOut: best.out,
      };
      return {
        ok: true,
        quote: {
          provider: "direct_amm",
          out: best.out,
          providerMin: best.minOut,
          route: [
            {
              venue: best.decoded.spec.label,
              inMint: request.sell,
              outMint: request.buy,
              shareBps: 10_000,
            },
          ],
          fees: [],
          providerImpactPct: Number(best.priceImpactBps) / 100,
          quotedAt: now,
          expiresAt: unixMs(now + OFFER_TTL_MS),
          routeHash: routeHash("direct_amm", [
            best.decoded.spec.poolAddress,
            request.sell,
            request.buy,
          ]),
          payload,
        },
      };
    },
    async build(quoted, taker: Wallet, ctx: ProviderContext): Promise<BuildResult> {
      if (!isPayload(quoted.payload)) return { ok: false, status: "invalid_response" };
      const { poolAddress, request, shownOut } = quoted.payload;
      const spec = pools.find((p) => p.poolAddress === poolAddress);
      if (spec === undefined) return { ok: false, status: "no_route" };

      const accounts = await takerAccounts(taker, request.sell, request.buy);
      if (accounts === null) return { ok: false, status: "unavailable" };

      const fetched = await fetchEvaluatedPools(options.rpc, [spec], request, ctx.signal);
      if (!fetched.ok) return fetched;
      const fresh = fetched.evaluated[0];
      if (fresh === undefined) return { ok: false, status: "no_route" };

      const floor = floorAfterSlippage(shownOut, request.slippageBps);
      if (fresh.out < floor) {
        ctx.log.warn("order.refused", { provider: "direct_amm", reason: "worse_than_shown" });
        return { ok: false, status: "no_route" };
      }

      let minOut = floor;
      if (fresh.minOut > minOut) minOut = fresh.minOut;
      let swap: Ix;
      if (fresh.decoded.kind === "raydium-cpmm") {
        const s = fresh.decoded.state;
        const z = fresh.isZeroToOne;
        swap = buildRaydiumCpmmSwapIx({
          payer: accounts.taker,
          ammConfig: spec.ammConfig ?? s.ammConfig,
          pool: spec.poolAddress,
          userTokenIn: accounts.source,
          userTokenOut: accounts.destination,
          vaultIn: z ? s.token0Vault : s.token1Vault,
          vaultOut: z ? s.token1Vault : s.token0Vault,
          tokenInProgram: z ? s.token0Program : s.token1Program,
          tokenOutProgram: z ? s.token1Program : s.token0Program,
          mintIn: z ? s.token0Mint : s.token1Mint,
          mintOut: z ? s.token1Mint : s.token0Mint,
          observation: s.observationKey,
          amountIn: request.amount,
          minOut,
        });
      } else {
        const s = fresh.decoded.state;
        const z = fresh.isZeroToOne;
        let authority: Address;
        try {
          [authority] = await getProgramDerivedAddress({
            programAddress: SABER_PROGRAM,
            seeds: [getAddressEncoder().encode(spec.poolAddress)],
          });
        } catch {
          return { ok: false, status: "invalid_response" };
        }
        swap = buildSaberSwapIx({
          pool: spec.poolAddress,
          authority,
          user: accounts.taker,
          userSource: accounts.source,
          vaultSource: z ? s.reservesA : s.reservesB,
          vaultDestination: z ? s.reservesB : s.reservesA,
          userDestination: accounts.destination,
          adminFeeDestination: z ? s.adminFeesB : s.adminFeesA,
          amountIn: request.amount,
          minOut,
        });
      }

      return {
        ok: true,
        parts: {
          swap,
          lookupTables: [],
          quotedOut: fresh.out,
          providerMin: minOut,
          cuHint: null,
          sourceAccount: accounts.source,
          destinationAccount: accounts.destination,
        },
      };
    },
  };
}
