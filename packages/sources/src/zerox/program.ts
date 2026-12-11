/**
 * 0x Swap API on Solana constants and Settler program details (zerox/NOTES.md, checked
 * 2026-12-11).
 */
import { type Address, address } from "@solana/kit";

export const ZEROX_BASE_URL = "https://api.0x.org/solana";

/**
 * 0x Settler router program on Solana mainnet (executable BPF upgradeable account,
 * programData 9euj8wLfhHwoF1DUhFRgoc1D7ugYueSVcCMT6bPymsdd, verified via getAccountInfo
 * 2026-12-11).
 */
export const ZEROX_SETTLER_PROGRAM: Address = address(
  "Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m",
);

/**
 * 0x's native-SOL sentinel mint. We never send it (we always send WSOL_MINT so our composer
 * wraps, guards with Lighthouse, and unwraps the taker's wSOL ATA) and refuse it in routes.
 */
export const ZEROX_NATIVE_SOL = "So11111111111111111111111111111111111111111";

/**
 * 1-byte native instruction tag observed on finalized Solana mainnet Settler swap transactions
 * on 2026-12-11 (no public Anchor IDL exists; verify against a live keyed API response).
 */
export const SETTLER_SWAP_TAG = Uint8Array.of(0x00);

/**
 * Fixed account positions observed on finalized Solana mainnet Settler `0x00` swaps (2026-12-11):
 * `accounts[0]` is the taker's writable source ATA and `accounts[1]` is the taker's writable
 * destination ATA (native-SOL-input swaps put the wallet at `accounts[0]` instead).
 */
export const SETTLER_SWAP_ACCOUNTS = {
  source: 0,
  destination: 1,
} as const;

/**
 * Fixed header layout observed on finalized Solana mainnet Settler `0x00` swaps (2026-12-11):
 * `[tag: u8 (0x00), zid: [u8; 12], amount_in: u64 LE, min_amount_out: u64 LE, ...hops]`.
 */
export const SETTLER_SWAP_DATA = {
  zid: 1,
  zidLength: 12,
  amountIn: 13,
  minAmountOut: 21,
  minLength: 29,
} as const;

/**
 * Bytes reserved in v0 for our composer's instructions (compute budget, ATA setup, wSOL wrap,
 * Lighthouse write/assert/close, wSOL unwrap, and landing tip).
 */
export const ZEROX_RESERVE_BYTES = 280;
