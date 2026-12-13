/**
 * Concentrated-liquidity pool evaluation (Orca Whirlpools, Raydium CLMM, PancakeSwap CLMM,
 * Byreal CLMM, Meteora DAMM v2) via exact bigint single-step Q64.64 math.
 */
import type { QuoteRequest } from "@upb/core/model/offer";
import { ORCA_WHIRLPOOL_PROGRAM, RAYDIUM_CLMM_PROGRAM } from "@upb/solana/amm/clmm";
import {
  BYREAL_CLMM_PROGRAM,
  decodeRaydiumClmmPool,
  PANCAKESWAP_CLMM_PROGRAM,
} from "@upb/solana/amm/clmm-extra";
import { METEORA_DAMM_V2_PROGRAM } from "@upb/solana/amm/cpmm";
import { decodeWhirlpoolPool } from "@upb/solana/amm/decoders";
import { decodeMeteoraDammV2Pool } from "@upb/solana/amm/decoders-extra";
import type { AccountInfo } from "@upb/solana/types";
import { type DirectEvaluation, evalClmm } from "./evaluate-special";
import type { DirectPoolSpec, DirectVenueProviderId } from "./pools-directory";

export function matchClmmPool(
  venue: DirectVenueProviderId,
  spec: DirectPoolSpec,
  acc: AccountInfo,
  req: QuoteRequest,
): DirectEvaluation | null {
  if (venue === "orca" && acc.owner === ORCA_WHIRLPOOL_PROGRAM) {
    const s = decodeWhirlpoolPool(acc.data);
    return (
      s &&
      evalClmm(spec, s.tokenMintA, s.tokenMintB, s.sqrtPriceX64, s.liquidity, s.feeRate, false, req)
    );
  }
  const clmmProg =
    (venue === "raydium_clmm" && acc.owner === RAYDIUM_CLMM_PROGRAM) ||
    (venue === "pancakeswap" && acc.owner === PANCAKESWAP_CLMM_PROGRAM) ||
    (venue === "byreal" && acc.owner === BYREAL_CLMM_PROGRAM);
  if (clmmProg) {
    const s = decodeRaydiumClmmPool(acc.data);
    return (
      s &&
      evalClmm(
        spec,
        s.tokenMint0,
        s.tokenMint1,
        s.sqrtPriceX64,
        s.liquidity,
        spec.feeNum,
        s.swapsDisabled,
        req,
      )
    );
  }
  if (venue === "meteora_damm_v2" && acc.owner === METEORA_DAMM_V2_PROGRAM) {
    const s = decodeMeteoraDammV2Pool(acc.data);
    return (
      s &&
      evalClmm(
        spec,
        s.tokenAMint,
        s.tokenBMint,
        s.sqrtPrice,
        s.liquidity,
        spec.feeNum,
        s.disabled,
        req,
      )
    );
  }
  return null;
}
