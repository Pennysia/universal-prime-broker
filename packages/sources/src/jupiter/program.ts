/**
 * Jupiter's swap program and the one instruction we accept from `/swap/v2/build`, read from the
 * program's on-chain Anchor IDL (account C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa, fetched
 * 2026-12-11; see jupiter/NOTES.md).
 */
import { type Address, address } from "@solana/kit";
import { hexBytes } from "../instruction";

export const JUPITER_PROGRAM: Address = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");

/** sha256("global:route_v2")[0..8]; matches the IDL and the 2026-12-10 spike. */
export const ROUTE_V2 = hexBytes("bb64facc31c4af14");

/**
 * sha256("global:shared_accounts_route_v2")[0..8]. `/build` returns it for some routes (seen
 * 2026-12-11 on a Raydium CLMM + Deriverse route, about 1 in 16 SOL → USDC builds). It is not
 * on our rules: the parser answers such a build `no_route` (a route we do not take), never
 * `invalid_response`.
 */
export const SHARED_ACCOUNTS_ROUTE_V2 = hexBytes("d19853937cfed8e9");

/** route_v2 accounts by index (IDL order). */
export const ROUTE_V2_ACCOUNTS = {
  userTransferAuthority: 0,
  userSourceTokenAccount: 1,
  userDestinationTokenAccount: 2,
  sourceMint: 3,
  destinationMint: 4,
  /** Optional; set when we pass destinationTokenAccount. */
  destinationTokenAccount: 7,
} as const;

/** route_v2 args after the discriminator: in_amount u64, quoted_out_amount u64,
 * slippage_bps u16, platform_fee_bps u16, positive_slippage_bps u16, route_plan vec. */
export const ROUTE_V2_DATA = {
  inAmount: 8,
  quotedOutAmount: 16,
  slippageBps: 24,
  platformFeeBps: 26,
  positiveSlippageBps: 28,
  /** Discriminator, the fixed args and the route plan's u32 length. */
  minLength: 34,
} as const;

export const JUPITER_BASE_URL = "https://api.jup.ag";
