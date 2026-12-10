/**
 * The swap programs Raydium may put in the swap slot (design 3.5, H12): its router with
 * `swap base in` (tag 0) only, the one instruction decompose.ts accepts. The router is a
 * native program with no published IDL: the layout comes from Raydium's published SDK and was
 * matched against a captured transaction. Tags 4 and 5 (the SDK's two-step route1/route2) and
 * every other tag are absent on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { RAYDIUM_ROUTER, SWAP_BASE_IN } from "./program";

export const RAYDIUM_ROUTER_SOURCE =
  "raydium-sdk-V2 src/raydium/tradeV2/instrument.ts swapBaseInAutoAccount (insId 0: amountIn u64, amountOut u64, one u128 price limit per CLMM hop) and src/common/programId.ts Router, read 2026-12-11 (no IDL is published for the router); matches the 2026-12-11 /transaction/swap-base-in capture";

export const RAYDIUM_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: RAYDIUM_ROUTER,
    label: "Raydium",
    discriminators: [{ bytes: SWAP_BASE_IN, name: "swap_base_in", source: RAYDIUM_ROUTER_SOURCE }],
  },
]);
