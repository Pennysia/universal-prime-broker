/**
 * The swap programs and discriminators Bitget Wallet may put in the swap slot
 * (design 3.5, H12): its documented Solana swap router and its active mainnet
 * aggregator router, limited to exact-in SPL-to-SPL swap instructions that spend
 * from the taker's input ATA and deliver to the taker's output ATA. Native-SOL
 * temporary-account variants (`swap_sol_spl_*`, `swap_spl_sol_*`), exact-out,
 * token-ledger, account-creation and claim instructions are absent on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import {
  BITGET_AGGREGATOR_PROGRAM,
  BITGET_SWAP_PROGRAM,
  SHARED_ACCOUNTS_ROUTE_V2,
  SWAP_SPL_SPL_V3,
  SWAP_SPL_SPL_V4,
  SWAP_SPL_WHITE_V4,
} from "./program";

export const BITGET_SWAP_DOCS_SOURCE =
  "Bitget Wallet Instruction Mode docs (https://web3.bitget.com/en/docs/trading/instruction-mode) Solana examples for JUPSjgjMFjU4453KMgxhqVmzep6W352bQpE4RsNqXAx (no on-chain Anchor IDL), checked 2026-12-11";

export const BITGET_AGGREGATOR_MAINNET_SOURCE =
  "Finalized Solana mainnet transactions of s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC (no on-chain Anchor IDL), read 2026-12-11";

export const BITGET_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: BITGET_SWAP_PROGRAM,
    label: "Bitget Wallet",
    discriminators: [
      {
        bytes: SHARED_ACCOUNTS_ROUTE_V2,
        name: "shared_accounts_route_v2",
        source: `${BITGET_SWAP_DOCS_SOURCE}; decoded from official example data 0ZhTk3z+2Ok... = sha256('global:shared_accounts_route_v2')[0..8]`,
      },
    ],
  },
  {
    program: BITGET_AGGREGATOR_PROGRAM,
    label: "Bitget Wallet",
    discriminators: [
      {
        bytes: SWAP_SPL_SPL_V3,
        name: "swap_spl_spl_v3",
        source: `${BITGET_AGGREGATOR_MAINNET_SOURCE}; tx 4N4S8ydDChWtMbMHA38vFTPAowiEXoiVNmUZaJeqPAuaaqNLbdwvaYjQTiwCwnqegEyRPchUf2N7r6ezCiffbWfa (Instruction: SwapSplSplV3) = sha256('global:swap_spl_spl_v3')[0..8]`,
      },
      {
        bytes: SWAP_SPL_WHITE_V4,
        name: "swap_spl_white_v4",
        source: `${BITGET_AGGREGATOR_MAINNET_SOURCE}; tx 2LJ7GcAU7ZqpTfvT4MhJWmicGgqR8XvKf93KiNDvASUgzAv8rMCTiAgoVqQZkskco2hC4RurfADN3wfXAB1VL1BB (Instruction: SwapSplWhiteV4) = sha256('global:swap_spl_white_v4')[0..8]`,
      },
      {
        bytes: SWAP_SPL_SPL_V4,
        name: "swap_spl_spl_v4",
        source:
          "Live Bitget Wallet /bgw-pro/swapx/pro/swap response on s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC, verified 2026-12-14 = sha256('global:swap_spl_spl_v4')[0..8]",
      },
    ],
  },
]);
