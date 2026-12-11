/**
 * The swap programs 0x may put in the swap slot (design 3.5, H12): 0x Settler on Solana with
 * its 1-byte native swap tag `0x00` only, the one discriminator parse.ts accepts. Settler has
 * no published Anchor IDL; tag `0x00` was observed across finalized Solana mainnet swap
 * transactions on 2026-12-11 (see zerox/NOTES.md). Every other discriminator is absent on
 * purpose and refused by policy.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { SETTLER_SWAP_TAG, ZEROX_SETTLER_PROGRAM } from "./program";

export const ZEROX_SETTLER_SOURCE =
  "Finalized Solana mainnet transactions of Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m (e.g. 3DL8yuLY8kE15RE69tQnuu5Ng4cm9XBC7rXRmvzfgoHASP2Xs6YLUaegj6QVeeiauAusDFQmiPSG74XWk2kr5A7Q and m8UwdUrfWhFRopjzEnfGM4crFijDtb5cukBgDX8AMnwphrnfSXGhf5Y1iqeSez2pQzEm6ZqcnbbUH1KkHPppdiX, 1-byte native tag 0x00), read 2026-12-11 (no public Anchor IDL; verify against live keyed API response)";

export const ZEROX_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: ZEROX_SETTLER_PROGRAM,
    label: "0x",
    discriminators: [{ bytes: SETTLER_SWAP_TAG, name: "swap", source: ZEROX_SETTLER_SOURCE }],
  },
]);
