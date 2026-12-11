/**
 * Swap program rule for LiquidMesh (design 3.5, H12): the official Solana router program
 * `HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ` with its Anchor `swap` discriminator only.
 * Any other instruction on the same program is refused by both unpack.ts and checkPolicy.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { LIQUIDMESH_ROUTER_PROGRAM, LIQUIDMESH_SWAP_DISCRIMINATOR } from "./program";

export const LIQUIDMESH_ROUTER_SOURCE =
  "LiquidMesh Solana router HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ (https://docs.liquidmesh.io/docs/smart-contracts, verified executable at mainnet slot 480183102 on 2026-12-11; Anchor global:swap = sha256('global:swap')[0..8] confirmed on mainnet transactions 47fEb8GhBjZMvGSCcH156XCV9PyKkzFoPf1v9qyMppN3MsjWmDc6kzsQ3rsdZ8kqdLJeK7R7wWU3Vo8nYq9yvUJa and 4Tjh3R1X8gMhNYbhreKK9yFbpicYfNTDbToZCq75gdHCGMDzwpgnKH11VbjoWR3xJjcNdgRHPTZNab6qzYB7hRsp, 2026-12-11)";

export const LIQUIDMESH_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: LIQUIDMESH_ROUTER_PROGRAM,
    label: "LiquidMesh",
    discriminators: [
      {
        bytes: LIQUIDMESH_SWAP_DISCRIMINATOR,
        name: "swap",
        source: LIQUIDMESH_ROUTER_SOURCE,
      },
    ],
  },
]);
