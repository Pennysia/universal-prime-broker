/**
 * Raydium-CLMM compatible pool decoder (`decodeRaydiumClmmPool`), swap instruction builders,
 * and SwapProgramRule allowlists for:
 * - PancakeSwap CLMM (HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq)
 * - Byreal CLMM (REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2)
 */
import { type Address, address } from "@solana/kit";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { Ix, SwapProgramRule } from "../types";
import { MAX_SQRT_PRICE_X64, MIN_SQRT_PRICE_X64 } from "./clmm";
import {
  acct,
  assertU64,
  concatBytes,
  hasDiscriminator,
  MEMO_PROGRAM,
  readAddress,
  readI32Le,
  readU8,
  readU16Le,
  readU128Le,
  writeU64Le,
  writeU128Le,
} from "./types";

export const PANCAKESWAP_CLMM_PROGRAM: Address = address(
  "HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq",
);
export const BYREAL_CLMM_PROGRAM: Address = address("REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2");

const SWAP_V2_DISC = Uint8Array.from([43, 4, 237, 11, 26, 201, 30, 98]);
const POOL_STATE_DISC = [247, 237, 227, 245, 215, 195, 222, 70] as const;

export const RAYDIUM_CLMM_POOL_SIZE = 1544;
const CLMM_SWAP_DISABLED_BIT = 1 << 4;
const CLMM_MIN_TICK = -443_636;
const CLMM_MAX_TICK = 443_636;

export interface RaydiumClmmPoolState {
  ammConfig: Address;
  tokenMint0: Address;
  tokenMint1: Address;
  tokenVault0: Address;
  tokenVault1: Address;
  observationKey: Address;
  tickSpacing: number;
  liquidity: bigint;
  sqrtPriceX64: bigint;
  tickCurrent: number;
  status: number;
  swapsDisabled: boolean;
}

/**
 * Decodes Raydium CLMM / PancakeSwap CLMM / Byreal CLMM `PoolState` (`#[repr(C, packed)]`).
 * Verified offsets against `raydium-io/raydium-clmm` `programs/amm/src/states/pool.rs`.
 * Fails closed (`null`) on bad discriminator, truncated account, or out-of-range invariants.
 */
export function decodeRaydiumClmmPool(d: Uint8Array): RaydiumClmmPoolState | null {
  if (d.length < RAYDIUM_CLMM_POOL_SIZE || !hasDiscriminator(d, POOL_STATE_DISC)) return null;
  const ammConfig = readAddress(d, 9);
  const tokenMint0 = readAddress(d, 73);
  const tokenMint1 = readAddress(d, 105);
  const tokenVault0 = readAddress(d, 137);
  const tokenVault1 = readAddress(d, 169);
  const observationKey = readAddress(d, 201);
  const tickSpacing = readU16Le(d, 235);
  const liquidity = readU128Le(d, 237);
  const sqrtPriceX64 = readU128Le(d, 253);
  const tickCurrent = readI32Le(d, 269);
  const status = readU8(d, 389);
  if (
    !ammConfig ||
    !tokenMint0 ||
    !tokenMint1 ||
    !tokenVault0 ||
    !tokenVault1 ||
    !observationKey ||
    !tickSpacing ||
    liquidity === null ||
    sqrtPriceX64 === null ||
    sqrtPriceX64 < MIN_SQRT_PRICE_X64 ||
    sqrtPriceX64 > MAX_SQRT_PRICE_X64 ||
    tickCurrent === null ||
    tickCurrent < CLMM_MIN_TICK ||
    tickCurrent > CLMM_MAX_TICK ||
    status === null ||
    tokenMint0 === tokenMint1
  ) {
    return null;
  }
  return {
    ammConfig,
    tokenMint0,
    tokenMint1,
    tokenVault0,
    tokenVault1,
    observationKey,
    tickSpacing,
    liquidity,
    sqrtPriceX64,
    tickCurrent,
    status,
    swapsDisabled: (status & CLMM_SWAP_DISABLED_BIT) !== 0,
  };
}

export interface ClmmV2SwapArgs {
  user: Address;
  ammConfig: Address;
  pool: Address;
  userTokenIn: Address;
  userTokenOut: Address;
  vaultIn: Address;
  vaultOut: Address;
  observation: Address;
  mintIn: Address;
  mintOut: Address;
  bitmapExtension: Address | null;
  tickArrays: readonly Address[];
  amountIn: bigint;
  minOut: bigint;
  sqrtPriceLimitX64?: bigint;
}

function buildClmmV2SwapIx(program: Address, venue: string, p: ClmmV2SwapArgs): Ix {
  assertU64(p.amountIn, `${venue} amountIn`);
  assertU64(p.minOut, `${venue} minOut`, true);
  return {
    programAddress: program,
    accounts: [
      acct(p.user, "rs"),
      acct(p.ammConfig, "r"),
      acct(p.pool, "w"),
      acct(p.userTokenIn, "w"),
      acct(p.userTokenOut, "w"),
      acct(p.vaultIn, "w"),
      acct(p.vaultOut, "w"),
      acct(p.observation, "w"),
      acct(TOKEN_PROGRAM, "r"),
      acct(TOKEN_2022_PROGRAM, "r"),
      acct(MEMO_PROGRAM, "r"),
      acct(p.mintIn, "r"),
      acct(p.mintOut, "r"),
      ...(p.bitmapExtension !== null ? [acct(p.bitmapExtension, "r")] : []),
      ...p.tickArrays.map((ta) => acct(ta, "w")),
    ],
    data: concatBytes(
      SWAP_V2_DISC,
      writeU64Le(p.amountIn),
      writeU64Le(p.minOut),
      writeU128Le(p.sqrtPriceLimitX64 ?? 0n),
      Uint8Array.from([1]),
    ),
  };
}

export function buildPancakeSwapClmmSwapIx(p: ClmmV2SwapArgs): Ix {
  return buildClmmV2SwapIx(PANCAKESWAP_CLMM_PROGRAM, "pancakeswap", p);
}

export function buildByrealClmmSwapIx(p: ClmmV2SwapArgs): Ix {
  return buildClmmV2SwapIx(BYREAL_CLMM_PROGRAM, "byreal", p);
}

export const CLMM_EXTRA_PROGRAM_RULES: readonly SwapProgramRule[] = [
  {
    program: PANCAKESWAP_CLMM_PROGRAM,
    label: "PancakeSwap CLMM",
    discriminators: [
      {
        bytes: SWAP_V2_DISC,
        name: "swap_v2",
        source: "https://github.com/pancakeswap/pancake-solana-clmm (2026-12-13)",
      },
    ],
  },
  {
    program: BYREAL_CLMM_PROGRAM,
    label: "Byreal CLMM",
    discriminators: [
      {
        bytes: SWAP_V2_DISC,
        name: "swap_v2",
        source: "https://github.com/byreal-io/byreal-clmm (2026-12-13)",
      },
    ],
  },
];
