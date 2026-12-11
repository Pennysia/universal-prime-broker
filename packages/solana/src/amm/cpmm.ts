/**
 * Constant-product AMM exact bigint math (`quoteConstantProduct`), swap instruction builders,
 * and SwapProgramRule allowlists for:
 * - Raydium CPMM (CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C)
 * - Raydium AMM v4 (675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8)
 * - PumpSwap (pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA)
 * - Meteora DAMM v2 (cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG)
 */
import { type Address, address } from "@solana/kit";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { Ix, SwapProgramRule } from "../types";
import {
  type AmmQuoteResult,
  acct,
  applySlippageFloor,
  assertU64,
  ceilDiv,
  computePriceImpactBps,
  concatBytes,
  U64_MAX,
  U128_MAX,
  writeU64Le,
} from "./types";

export const RAYDIUM_CPMM_PROGRAM: Address = address(
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
);
export const RAYDIUM_AMM_V4_PROGRAM: Address = address(
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
);
export const PUMPSWAP_PROGRAM: Address = address("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
export const METEORA_DAMM_V2_PROGRAM: Address = address(
  "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
);

export const RAYDIUM_CPMM_AUTHORITY: Address = address(
  "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
);
export const PUMPSWAP_GLOBAL_CONFIG: Address = address(
  "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
);
export const PUMPSWAP_FEE_CONFIG: Address = address("5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx");
export const DAMM_V2_POOL_AUTHORITY: Address = address(
  "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC",
);

const CPMM_SWAP_BASE_INPUT = Uint8Array.from([143, 190, 90, 218, 196, 30, 51, 222]);
const AMM_V4_SWAP_BASE_IN_V2 = Uint8Array.from([16]);
const PUMPSWAP_BUY_EXACT_QUOTE_V2 = Uint8Array.from([194, 171, 28, 70, 104, 77, 91, 47]);
const PUMPSWAP_SELL_V2 = Uint8Array.from([93, 246, 130, 60, 231, 233, 64, 178]);
const DAMM_V2_SWAP = Uint8Array.from([248, 198, 158, 145, 225, 117, 135, 200]);

export interface ConstantProductParams {
  amountIn: bigint;
  reserveIn: bigint;
  reserveOut: bigint;
  feeNumerator: bigint;
  feeDenominator: bigint;
  slippageBps: bigint;
  paused?: boolean;
}

/**
 * Exact constant-product swap quote: fee rounds up against trader, output floors down,
 * invariant k' >= k is verified, and all degenerate/paused/overflow inputs fail closed.
 */
export function quoteConstantProduct(p: ConstantProductParams): AmmQuoteResult | null {
  if (p.paused) return null;
  if (p.amountIn <= 0n || p.amountIn > U64_MAX) return null;
  if (p.reserveIn <= 0n || p.reserveOut <= 0n) return null;
  if (p.feeDenominator <= 0n || p.feeNumerator < 0n || p.feeNumerator >= p.feeDenominator) {
    return null;
  }
  const feeAmount = ceilDiv(p.amountIn * p.feeNumerator, p.feeDenominator);
  if (feeAmount === null || feeAmount >= p.amountIn) return null;
  const netIn = p.amountIn - feeAmount;
  const denominator = p.reserveIn + netIn;
  if (denominator <= 0n) return null;
  const amountOut = (netIn * p.reserveOut) / denominator;
  if (amountOut <= 0n || amountOut >= p.reserveOut || amountOut > U64_MAX) return null;
  const invariantBefore = p.reserveIn * p.reserveOut;
  const invariantAfter = denominator * (p.reserveOut - amountOut);
  if (invariantAfter > U128_MAX || invariantAfter < invariantBefore) return null;
  const minOut = applySlippageFloor(amountOut, p.slippageBps);
  if (minOut === null) return null;
  const spotOut = (p.amountIn * p.reserveOut) / p.reserveIn;
  return {
    amountOut,
    feeAmount,
    minOut,
    priceImpactBps: computePriceImpactBps(spotOut, amountOut),
  };
}

export function buildRaydiumCpmmSwapIx(p: {
  payer: Address;
  ammConfig: Address;
  pool: Address;
  userTokenIn: Address;
  userTokenOut: Address;
  vaultIn: Address;
  vaultOut: Address;
  tokenInProgram: Address;
  tokenOutProgram: Address;
  mintIn: Address;
  mintOut: Address;
  observation: Address;
  amountIn: bigint;
  minOut: bigint;
}): Ix {
  assertU64(p.amountIn, "raydium-cpmm amountIn");
  assertU64(p.minOut, "raydium-cpmm minOut", true);
  return {
    programAddress: RAYDIUM_CPMM_PROGRAM,
    accounts: [
      acct(p.payer, "rs"),
      acct(RAYDIUM_CPMM_AUTHORITY, "r"),
      acct(p.ammConfig, "r"),
      acct(p.pool, "w"),
      acct(p.userTokenIn, "w"),
      acct(p.userTokenOut, "w"),
      acct(p.vaultIn, "w"),
      acct(p.vaultOut, "w"),
      acct(p.tokenInProgram, "r"),
      acct(p.tokenOutProgram, "r"),
      acct(p.mintIn, "r"),
      acct(p.mintOut, "r"),
      acct(p.observation, "w"),
    ],
    data: concatBytes(CPMM_SWAP_BASE_INPUT, writeU64Le(p.amountIn), writeU64Le(p.minOut)),
  };
}

export function buildRaydiumAmmV4SwapIx(p: {
  pool: Address;
  authority: Address;
  coinVault: Address;
  pcVault: Address;
  userTokenIn: Address;
  userTokenOut: Address;
  user: Address;
  amountIn: bigint;
  minOut: bigint;
}): Ix {
  assertU64(p.amountIn, "raydium-amm-v4 amountIn");
  assertU64(p.minOut, "raydium-amm-v4 minOut", true);
  return {
    programAddress: RAYDIUM_AMM_V4_PROGRAM,
    accounts: [
      acct(TOKEN_PROGRAM, "r"),
      acct(p.pool, "w"),
      acct(p.authority, "r"),
      acct(p.coinVault, "w"),
      acct(p.pcVault, "w"),
      acct(p.userTokenIn, "w"),
      acct(p.userTokenOut, "w"),
      acct(p.user, "rs"),
    ],
    data: concatBytes(AMM_V4_SWAP_BASE_IN_V2, writeU64Le(p.amountIn), writeU64Le(p.minOut)),
  };
}

export function buildPumpSwapIx(p: {
  side: "buy" | "sell";
  pool: Address;
  user: Address;
  baseMint: Address;
  quoteMint: Address;
  userBaseAccount: Address;
  userQuoteAccount: Address;
  poolBaseVault: Address;
  poolQuoteVault: Address;
  baseTokenProgram: Address;
  quoteTokenProgram: Address;
  userVolumeAccumulator: Address;
  protocolFeeRecipientAta: Address;
  eventAuthority: Address;
  amountIn: bigint;
  minOut: bigint;
}): Ix {
  assertU64(p.amountIn, "pumpswap amountIn");
  assertU64(p.minOut, "pumpswap minOut", true);
  const disc = p.side === "buy" ? PUMPSWAP_BUY_EXACT_QUOTE_V2 : PUMPSWAP_SELL_V2;
  return {
    programAddress: PUMPSWAP_PROGRAM,
    accounts: [
      acct(p.pool, "w"),
      acct(p.user, "ws"),
      acct(PUMPSWAP_GLOBAL_CONFIG, "r"),
      acct(p.baseMint, "r"),
      acct(p.quoteMint, "r"),
      acct(p.userBaseAccount, "w"),
      acct(p.userQuoteAccount, "w"),
      acct(p.poolBaseVault, "w"),
      acct(p.poolQuoteVault, "w"),
      acct(p.baseTokenProgram, "r"),
      acct(p.quoteTokenProgram, "r"),
      acct(SYSTEM_PROGRAM, "r"),
      acct(p.userVolumeAccumulator, "w"),
      acct(PUMPSWAP_FEE_CONFIG, "r"),
      acct(p.protocolFeeRecipientAta, "w"),
      acct(p.eventAuthority, "r"),
      acct(PUMPSWAP_PROGRAM, "r"),
    ],
    data: concatBytes(disc, writeU64Le(p.amountIn), writeU64Le(p.minOut)),
  };
}

export function buildMeteoraDammV2SwapIx(p: {
  pool: Address;
  userTokenIn: Address;
  userTokenOut: Address;
  tokenAVault: Address;
  tokenBVault: Address;
  tokenAMint: Address;
  tokenBMint: Address;
  user: Address;
  tokenAProgram: Address;
  tokenBProgram: Address;
  eventAuthority: Address;
  amountIn: bigint;
  minOut: bigint;
}): Ix {
  assertU64(p.amountIn, "meteora-damm-v2 amountIn");
  assertU64(p.minOut, "meteora-damm-v2 minOut", true);
  return {
    programAddress: METEORA_DAMM_V2_PROGRAM,
    accounts: [
      acct(DAMM_V2_POOL_AUTHORITY, "r"),
      acct(p.pool, "w"),
      acct(p.userTokenIn, "w"),
      acct(p.userTokenOut, "w"),
      acct(p.tokenAVault, "w"),
      acct(p.tokenBVault, "w"),
      acct(p.tokenAMint, "r"),
      acct(p.tokenBMint, "r"),
      acct(p.user, "rs"),
      acct(p.tokenAProgram, "r"),
      acct(p.tokenBProgram, "r"),
      acct(METEORA_DAMM_V2_PROGRAM, "r"),
      acct(p.eventAuthority, "r"),
      acct(METEORA_DAMM_V2_PROGRAM, "r"),
    ],
    data: concatBytes(DAMM_V2_SWAP, writeU64Le(p.amountIn), writeU64Le(p.minOut)),
  };
}

export const CPMM_PROGRAM_RULES: readonly SwapProgramRule[] = [
  {
    program: RAYDIUM_CPMM_PROGRAM,
    label: "Raydium CPMM",
    discriminators: [
      {
        bytes: CPMM_SWAP_BASE_INPUT,
        name: "swap_base_input",
        source: "https://github.com/raydium-io/raydium-cp-swap (2026-12-11)",
      },
    ],
  },
  {
    program: RAYDIUM_AMM_V4_PROGRAM,
    label: "Raydium AMM v4",
    discriminators: [
      {
        bytes: AMM_V4_SWAP_BASE_IN_V2,
        name: "SwapBaseInV2",
        source: "https://github.com/raydium-io/raydium-amm (2026-12-11)",
      },
    ],
  },
  {
    program: PUMPSWAP_PROGRAM,
    label: "PumpSwap",
    discriminators: [
      {
        bytes: PUMPSWAP_BUY_EXACT_QUOTE_V2,
        name: "buy_exact_quote_in_v2",
        source: "https://github.com/pump-fun/pump-public-docs (2026-12-11)",
      },
      {
        bytes: PUMPSWAP_SELL_V2,
        name: "sell_v2",
        source: "https://github.com/pump-fun/pump-public-docs (2026-12-11)",
      },
    ],
  },
  {
    program: METEORA_DAMM_V2_PROGRAM,
    label: "Meteora DAMM v2",
    discriminators: [
      {
        bytes: DAMM_V2_SWAP,
        name: "swap",
        source: "https://github.com/MeteoraAg/damm-v2 (2026-12-11)",
      },
    ],
  },
];
