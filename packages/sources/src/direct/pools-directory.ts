/**
 * Direct Solana mainnet pool & stake-pool directory types and lookup helpers.
 */
import { type Address, address } from "@solana/kit";
import type { Mint } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";
import { BSOL_MINT, JITOSOL_MINT, JUPSOL_MINT, MAINNET_POOL_ROWS, SOL_MINT } from "./pools-data";

export { SOL_MINT };

export type DirectVenueProviderId = Extract<
  ProviderId,
  | "raydium_cpmm"
  | "raydium_amm"
  | "raydium_clmm"
  | "orca"
  | "meteora_dlmm"
  | "meteora_damm_v2"
  | "meteora_damm_v1"
  | "meteora_dbc"
  | "pumpswap"
  | "pumpfun"
  | "launchlab"
  | "pancakeswap"
  | "byreal"
  | "saber"
  | "sanctum"
  | "sanctum_infinity"
  | "manifest"
  | "archer"
  | "deriverse"
  | "dooar"
  | "metadao"
  | "omnipair"
>;

export interface DirectPoolSpec {
  readonly poolAddress: Address;
  readonly venue: DirectVenueProviderId;
  readonly label: string;
  readonly mintA: Mint;
  readonly mintB: Mint;
  readonly feeNum: bigint;
  readonly feeDenom: bigint;
  readonly ammConfig?: Address;
}

export interface StakePoolSpec {
  readonly stakePool: Address;
  readonly lstMint: Mint;
  readonly label: string;
}

export const DIRECT_POOLS: readonly DirectPoolSpec[] = Object.freeze(
  MAINNET_POOL_ROWS.map((row) => ({
    poolAddress: address(row.p),
    venue: row.v,
    label: row.l,
    mintA: row.a,
    mintB: row.b,
    feeNum: row.fn,
    feeDenom: row.fd,
  })),
);

export const SANCTUM_STAKE_POOLS: readonly StakePoolSpec[] = Object.freeze([
  {
    stakePool: address("Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb"),
    lstMint: JITOSOL_MINT,
    label: "Sanctum SPL Stake Pool (JitoSOL)",
  },
  {
    stakePool: address("stk9ApL5HeVAwPLr3TLhDXdZS8ptVu7zp6ov8HFDuMi"),
    lstMint: BSOL_MINT,
    label: "Sanctum SPL Stake Pool (bSOL)",
  },
  {
    stakePool: address("8VpRhuxa7sUUepdY3kQiTmX9rS5vx4WgaXiAnXq4KCtr"),
    lstMint: JUPSOL_MINT,
    label: "Sanctum SPL Stake Pool (jupSOL)",
  },
]);

export function findVenuePools(
  venue: DirectVenueProviderId,
  sell: Mint,
  buy: Mint,
  pools: readonly DirectPoolSpec[] = DIRECT_POOLS,
): readonly DirectPoolSpec[] {
  if (sell === buy) return [];
  return pools.filter(
    (p) =>
      p.venue === venue &&
      ((p.mintA === sell && p.mintB === buy) || (p.mintA === buy && p.mintB === sell)),
  );
}

export function findStakePoolForLst(lstMint: Mint): StakePoolSpec | null {
  return SANCTUM_STAKE_POOLS.find((s) => s.lstMint === lstMint) ?? null;
}
