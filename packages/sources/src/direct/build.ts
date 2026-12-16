/**
 * Direct on-chain swap instruction builder for evaluated Solana AMM and stake-pool quotes.
 * Re-checks live state (`bypassCache: true`), enforces `floorAfterSlippage`, and builds exact
 * allowlisted swap instructions. Venues requiring unresolved tick/bin arrays fail closed cleanly.
 */
import { type Address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import type { Raw, Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  buildRaydiumAmmV4SwapIx,
  buildRaydiumCpmmSwapIx,
  RAYDIUM_AMM_V4_PROGRAM,
} from "@upb/solana/amm/cpmm";
import { buildSaberSwapIx, SABER_PROGRAM } from "@upb/solana/amm/stableswap";
import { buildStakePoolDepositSolIx, SPL_STAKE_POOL_PROGRAM } from "@upb/solana/amm/stake-clob";
import type { Ix } from "@upb/solana/types";
import { takerAccounts } from "../accounts";
import type { BuildResult, ProviderContext } from "../types";
import { type DirectEvaluation, evaluateDirectVenue } from "./evaluate";
import type { DirectPoolSpec, DirectVenueProviderId } from "./pools-directory";
import type { DirectRpcReader } from "./rpc-cache";

const encAddr = getAddressEncoder();
const RAYDIUM_AMM_AUTHORITY_SEED = new TextEncoder().encode("amm authority");
const STAKE_WITHDRAW_SEED = new TextEncoder().encode("withdraw");

export interface DirectPayload {
  readonly provider: DirectVenueProviderId;
  readonly poolAddress: Address;
  readonly request: QuoteRequest;
  readonly shownOut: Raw;
}

export function isDirectPayload(
  value: unknown,
  expected: DirectVenueProviderId,
): value is DirectPayload {
  const v = value as Partial<DirectPayload> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    v.provider === expected &&
    typeof v.poolAddress === "string" &&
    v.request !== undefined &&
    typeof v.shownOut === "bigint" &&
    v.shownOut > 0n
  );
}

async function buildInstruction(
  fresh: DirectEvaluation,
  accounts: { taker: Address; source: Address; destination: Address },
  amountIn: bigint,
  minOut: bigint,
): Promise<Ix | null> {
  const b = fresh.buildData;
  if (b.kind === "raydium_cpmm") {
    const s = b.state;
    const z = fresh.isZeroToOne;
    return buildRaydiumCpmmSwapIx({
      payer: accounts.taker,
      ammConfig: b.spec.ammConfig ?? s.ammConfig,
      pool: b.spec.poolAddress,
      userTokenIn: accounts.source,
      userTokenOut: accounts.destination,
      vaultIn: z ? s.token0Vault : s.token1Vault,
      vaultOut: z ? s.token1Vault : s.token0Vault,
      tokenInProgram: z ? s.token0Program : s.token1Program,
      tokenOutProgram: z ? s.token1Program : s.token0Program,
      mintIn: z ? s.token0Mint : s.token1Mint,
      mintOut: z ? s.token1Mint : s.token0Mint,
      observation: s.observationKey,
      amountIn,
      minOut,
    });
  }
  if (b.kind === "raydium_amm") {
    const [authority] = await getProgramDerivedAddress({
      programAddress: RAYDIUM_AMM_V4_PROGRAM,
      seeds: [RAYDIUM_AMM_AUTHORITY_SEED],
    });
    return buildRaydiumAmmV4SwapIx({
      pool: b.spec.poolAddress,
      authority,
      coinVault: b.state.coinVault,
      pcVault: b.state.pcVault,
      userTokenIn: accounts.source,
      userTokenOut: accounts.destination,
      user: accounts.taker,
      amountIn,
      minOut,
    });
  }
  if (b.kind === "saber") {
    const s = b.state;
    const z = fresh.isZeroToOne;
    const [authority] = await getProgramDerivedAddress({
      programAddress: SABER_PROGRAM,
      seeds: [encAddr.encode(b.spec.poolAddress)],
    });
    return buildSaberSwapIx({
      pool: b.spec.poolAddress,
      authority,
      user: accounts.taker,
      userSource: accounts.source,
      vaultSource: z ? s.reservesA : s.reservesB,
      vaultDestination: z ? s.reservesB : s.reservesA,
      userDestination: accounts.destination,
      adminFeeDestination: z ? s.adminFeesB : s.adminFeesA,
      amountIn,
      minOut,
    });
  }
  if (b.kind === "sanctum") {
    const [withdrawAuthority] = await getProgramDerivedAddress({
      programAddress: SPL_STAKE_POOL_PROGRAM,
      seeds: [encAddr.encode(b.spec.stakePool), STAKE_WITHDRAW_SEED],
    });
    return buildStakePoolDepositSolIx({
      stakePool: b.spec.stakePool,
      withdrawAuthority,
      reserveStake: b.state.reserveStake,
      fundingAccount: accounts.taker,
      destinationPoolAccount: accounts.destination,
      managerFeeAccount: b.state.managerFeeAccount,
      referralFeeAccount: b.state.managerFeeAccount,
      poolMint: b.state.poolMint,
      lamportsIn: amountIn,
    });
  }
  return null;
}

export async function buildDirectSwap(
  venue: DirectVenueProviderId,
  payload: unknown,
  taker: Wallet,
  reader: DirectRpcReader,
  ctx: ProviderContext,
  pools?: readonly DirectPoolSpec[],
): Promise<BuildResult> {
  if (!isDirectPayload(payload, venue)) return { ok: false, status: "invalid_response" };
  const { poolAddress, request, shownOut } = payload;

  const accounts = await takerAccounts(taker, request.sell, request.buy, ctx.tokenPrograms);
  if (accounts === null) return { ok: false, status: "unavailable" };

  const targetPools =
    pools === undefined
      ? undefined
      : pools.filter((p) => p.venue === venue && p.poolAddress === poolAddress);
  const fetched = await evaluateDirectVenue(venue, reader, request, ctx.signal, targetPools, true);
  if (!fetched.ok) return fetched;
  const fresh = fetched.evaluations.find((e) => e.poolAddress === poolAddress);
  if (fresh === undefined) return { ok: false, status: "no_route" };

  const floor = floorAfterSlippage(shownOut, request.slippageBps);
  if (fresh.out < floor) {
    ctx.log.warn("order.refused", { provider: venue, reason: "worse_than_shown" });
    return { ok: false, status: "no_route" };
  }
  let minOut = floor;
  if (fresh.minOut > minOut) minOut = fresh.minOut;

  let swap: Ix | null;
  try {
    swap = await buildInstruction(fresh, accounts, request.amount, minOut);
  } catch {
    return { ok: false, status: "invalid_response" };
  }
  if (swap === null) return { ok: false, status: "unavailable" };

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
}
