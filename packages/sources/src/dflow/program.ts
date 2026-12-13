/**
 * DFlow Aggregator v4 (`DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH`) program constants,
 * discriminators, and instruction layouts, verified 2026-12-11 from the program's on-chain
 * Anchor IDL (`Cp2dCjxCWdktak2JiSrh87X6sz31EnDVKoTGtsHJvhYq`) and Solana mainnet transaction
 * `4NkWv5gVVXN1NmKX1M1U5VEKwLCRgrzL5bNwBkhga1xGtiCW9ypQXFWNnvbgfQhDDkPyy5bGBGos45PBdZKuM7aF`.
 */
import { type Address, address } from "@solana/kit";
import { hexBytes } from "../instruction";

/** Production Trading API host (`x-api-key` required). */
export const DFLOW_BASE_URL = "https://quote-api.dflow.net";

/** Keyless rate-limited developer host, enabled only when `DFLOW_API_KEY=dev`. */
export const DFLOW_DEV_BASE_URL = "https://dev-quote-api.dflow.net";

/** DFlow Aggregator v4 (`swap_orchestrator` v0.1.0). */
export const DFLOW_PROGRAM: Address = address("DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH");

/** Anchor event authority PDA: `["__event_authority"]` under `DFLOW_PROGRAM`. */
export const DFLOW_EVENT_AUTHORITY: Address = address(
  "8xeaWCsJYxRoudEZGJWURdfrtFhLYZz9b4iHJnW5tb3d",
);

/** Allowed swap discriminators: `sha256("global:<name>")[0..8]`. */
export const DFLOW_SWAP = hexBytes("f8c69e91e17587c8");
export const DFLOW_SWAP2 = hexBytes("414b3f4ceb5b5b88");

/** Non-swap and destination/fee/sponsor discriminators on `DFLOW_PROGRAM` (never allowed). */
export const DFLOW_SWAP_WITH_DESTINATION = hexBytes("a8ac184dc59c8765");
export const DFLOW_SWAP2_WITH_DESTINATION = hexBytes("5f7bd5f67a0156e7");
export const DFLOW_SWAP_WITH_DESTINATION_NATIVE = hexBytes("cd4d7f6cf120c4c3");
export const DFLOW_SWAP2_WITH_DESTINATION_NATIVE = hexBytes("de64b892bac469a5");
export const DFLOW_WRAP_SOL = hexBytes("2f3e9bac83cd25c9");
export const DFLOW_UNWRAP_SOL = hexBytes("63280e692d6bacc9");
export const DFLOW_TRANSFER_FEE = hexBytes("81a4c415b130b4a2");
export const DFLOW_TRANSFER_SOL = hexBytes("4e0aecf76d75154c");
export const DFLOW_TRANSFER_TO_SPONSOR = hexBytes("9bb38297c48bfda3");
export const DFLOW_CREATE_REFERRAL_ATA = hexBytes("2ee829905525aaaf");
export const DFLOW_WITHDRAW_FEES = hexBytes("c6d4ab6d90d7ae59");
export const DFLOW_CLOSE_EMPTY_TOKEN_ACCOUNT = hexBytes("e84b8c88fa4ee0bc");
export const DFLOW_INIT_MARKET_LEDGER = hexBytes("b72b8b4f7de1239f");

/** All six swap discriminators on `DFLOW_PROGRAM` (used to detect stray swaps in aux arrays). */
export const DFLOW_ALL_SWAP_DISCS: readonly Uint8Array[] = Object.freeze([
  DFLOW_SWAP,
  DFLOW_SWAP2,
  DFLOW_SWAP_WITH_DESTINATION,
  DFLOW_SWAP2_WITH_DESTINATION,
  DFLOW_SWAP_WITH_DESTINATION_NATIVE,
  DFLOW_SWAP2_WITH_DESTINATION_NATIVE,
]);

/** Fixed leading accounts of `swap` and `swap2` (IDL order). */
export const DFLOW_SWAP_ACCOUNTS = {
  tokenProgram: 0,
  associatedTokenProgram: 1,
  systemProgram: 2,
  userTokenAuthority: 3,
  eventAuthority: 4,
  program: 5,
  minLength: 6,
} as const;

/**
 * `SwapParams` layout (`swap`): 8-byte discriminator, `actions: Vec<Action>` (>= 1 spot swap
 * action; smallest fixed spot swap is 10 bytes), then 12-byte tail (`quoted_out_amount: u64`,
 * `slippage_bps: u16`, `platform_fee_bps: u16`).
 */
export const SWAP_DATA = {
  actionsLenOffset: 8,
  actionsOffset: 12,
  tailLength: 12,
  minLength: 34,
} as const;

/**
 * `Swap2Params` layout (`swap2`): 8-byte discriminator, `actions: Vec<Action>` (>= 1 spot swap
 * action; smallest fixed spot swap is 10 bytes), then 13-byte tail (`quoted_out_amount: u64`,
 * `slippage_bps: u16`, `platform_fee_bps: u16`, `positive_slippage_fee_limit_pct: u8`).
 */
export const SWAP2_DATA = {
  actionsLenOffset: 8,
  actionsOffset: 12,
  tailLength: 13,
  minLength: 35,
} as const;
