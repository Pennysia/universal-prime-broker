/**
 * The swap program and discriminator Binance Wallet may put in the swap slot (design 3.5, H12):
 * `BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5` with `SwapWithPositiveSlippageV4` (0x11) only.
 * Non-swap router instructions (`BatchCreateTokenAccounts` 0x07, wSOL close 0x09, and all other
 * tags) are excluded on purpose so no router setup/cleanup step can ever occupy the swap slot.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { BINANCE_ROUTER_PROGRAM, SWAP_WITH_POSITIVE_SLIPPAGE_V4 } from "./program";

export const BINANCE_RULES_SOURCE =
  `Solana mainnet program ${BINANCE_ROUTER_PROGRAM} (verified 2026-12-11 on mainnet txs ` +
  `4v3PZJZrkdPvwfVjew3M2XNyCWs7Q8PFiPJDYzsGMWQkBxZwmQkYHfs5ggBs3CHVmFVyMtTzkUTDnxsorPfZZ77N ` +
  `and QJNR664mAyJFoWUqLaJe4NJtFPdzZa3kSsBgopzTxVFsnmYwCBenXey7Z6rwH6NuZ8LGX4x6tBKc2WQJS1sBtiT; ` +
  `native 1-byte discriminator 0x11 = SwapWithPositiveSlippageV4)`;

export const BINANCE_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: BINANCE_ROUTER_PROGRAM,
    label: "Binance Wallet",
    discriminators: [
      {
        bytes: SWAP_WITH_POSITIVE_SLIPPAGE_V4,
        name: "SwapWithPositiveSlippageV4",
        source: BINANCE_RULES_SOURCE,
      },
    ],
  },
]);
