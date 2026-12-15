/**
 * Bulk.trade (Solana-native validator-embedded perp CLOB) pure instruction & signing builders.
 *
 * Verified against official Bulk-trade/bulk-keychain (`crates/bulk-keychain/src/{sdk_compat,solana}.rs`
 * and `tests/fixtures/wallet-mode-vectors.json`) on 2026-12-16:
 * - Mainnet vault program: `BULK2CNYn3mbgfYXEXiBBFxmmDChznpjQ4oRfce8w6R4`
 * - On-chain `deposit` (discriminant `2`, 6 accounts) & `request_withdraw` (discriminant `4`, 5 accounts)
 * - Off-chain signed market order (`POST /api/v1/order`, `x-bulk-sig-mode: base58`):
 *   `SigningLayout::Slippage` (`0xff*8 + "bulk-actions" + 0x02`) canonical binary action encoding
 *   wrapped in UTF-8 Base58 for universal Solana browser-wallet `signMessage` compatibility.
 *
 * Zero standing token approvals (Rule 8); exact bigint fixed-point 1e8 scaling (Rule 7).
 */

import { address } from "@solana/kit";
import { parseDecimal } from "@upb/core/decimal";
import { base58Decode, base58Encode } from "@upb/core/model/base58";
import { TOKEN_PROGRAM } from "../constants";
import { deriveAta } from "../tx/ata";
import { u64le } from "../tx/builders";
import type { Address, Ix } from "../types";

export const BULK_VAULT_PROGRAM_ID = address("BULK2CNYn3mbgfYXEXiBBFxmmDChznpjQ4oRfce8w6R4");
export const BULK_USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const BULK_VAULT_PDA = address("7Wpp33Dn5KKUFjaij4zKYy1XZ9kdBtHjUatAT6NcjjGt");
export const BULK_VAULT_TOKEN_ACCOUNT = address("HwdwwKH1tMXo7ggTKcA5cdQrpcgqSoVib2eQh3BiyEQL");
export const BULK_MIN_DEPOSIT_RAW = 1_000_000n; // 1 USDC (6 decimals)

export const BULK_DOMAIN_MAINNET = 1;
export const BULK_DOMAIN_TESTNET = 2;
export const BULK_DOMAIN_DEVNET = 3;
export type BulkSignatureDomain =
  | typeof BULK_DOMAIN_MAINNET
  | typeof BULK_DOMAIN_TESTNET
  | typeof BULK_DOMAIN_DEVNET;

const SLIPPAGE_LAYOUT_PREFIX = new Uint8Array([
  0xff,
  0xff,
  0xff,
  0xff,
  0xff,
  0xff,
  0xff,
  0xff,
  ...Buffer.from("bulk-actions", "ascii"),
  0x02,
]);

const ACTION_DISC_MARKET_ORDER = 0;
const DEPOSIT_DISC = 2;
const WITHDRAW_INTENT_DISC = 4;

export interface BulkMarketOrderInput {
  /** Bulk pair symbol, e.g. `"SOL-USD"` or `"BTC-USD"`. */
  readonly symbol: string;
  /** `true` = buy/long, `false` = sell/short. */
  readonly isBuy: boolean;
  /** Base-asset quantity as a positive decimal string (scaled to 1e8). */
  readonly size: string;
  /** Reduce-only flag (`true` when closing an existing position). */
  readonly reduceOnly: boolean;
  /** Isolated margin routing (`false` = base portfolio-margin account). */
  readonly isolated?: boolean;
  /** Optional slippage cap in bps (decimal string, e.g. `"100"` = 1%). */
  readonly slippageBps?: string | null;
  /** Fresh Unix nanosecond nonce (`bigint`, serialized as decimal string in JSON and u64 LE in bytes). */
  readonly nonce: bigint;
  /** Base58 master Solana account pubkey. */
  readonly account: Address;
  /** Network domain byte (defaults to `BULK_DOMAIN_MAINNET = 1`). */
  readonly domain?: BulkSignatureDomain;
}

export interface BulkPreparedMarketOrder {
  /** Raw canonical wincode signing bytes (`SigningLayout::Slippage` when slippage set, else Legacy). */
  readonly rawBytes: Uint8Array;
  /** UTF-8 bytes of Base58(rawBytes) for universal wallet `signMessage` (`x-bulk-sig-mode: base58`). */
  readonly base58SigningBytes: Uint8Array;
  /** Wire JSON fields for `POST /api/v1/order` (excluding `signature`). */
  readonly wireAction: Record<string, unknown>;
  readonly nonceStr: string;
}

function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

function concatBytes(parts: readonly (Uint8Array | readonly number[])[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function scaleE8(raw: string): bigint | null {
  const parsed = parseDecimal(raw.trim(), 8, "truncate");
  if (!parsed.ok || parsed.value <= 0n || parsed.value > 0xffff_ffff_ffff_ffffn) return null;
  return parsed.value;
}

/**
 * Encodes a single Bulk Market Order (`m`) into canonical `bulk-keychain` signing bytes + Base58
 * wallet-signing bytes (`x-bulk-sig-mode: base58`). Fails closed to `null` on invalid inputs.
 */
export function buildBulkMarketOrder(input: BulkMarketOrderInput): BulkPreparedMarketOrder | null {
  const sym = input.symbol.trim();
  if (sym.length === 0 || sym.length > 32) return null;
  if (input.nonce <= 0n || input.nonce > 0xffff_ffff_ffff_ffffn) return null;

  const accountBytes = base58Decode(input.account);
  if (accountBytes === null || accountBytes.length !== 32) return null;

  const szUnits = scaleE8(input.size);
  if (szUnits === null) return null;

  const slippageText = input.slippageBps?.trim() ?? "";
  const hasSlippage = slippageText !== "";
  const slippageUnits = hasSlippage ? scaleE8(slippageText) : null;
  if (hasSlippage && slippageUnits === null) return null;

  const isolated = input.isolated ?? false;
  const domain = input.domain ?? BULK_DOMAIN_MAINNET;
  const symBytes = Buffer.from(sym, "utf8");

  // Layout matches `bulk-keychain` `sdk_compat.rs`:
  // When `slippage` is present -> `SigningLayout::Slippage` (prefix + include_commission(None) + include_slippage(Some))
  // When `slippage` is omitted -> `SigningLayout::Legacy` (no prefix, 5 fields only).
  const chunks: (Uint8Array | readonly number[])[] = [];
  if (hasSlippage) chunks.push(SLIPPAGE_LAYOUT_PREFIX);
  chunks.push(u64le(1n)); // actions vec length = 1
  chunks.push(u32le(ACTION_DISC_MARKET_ORDER)); // TxAction::MarketOrder discriminant = 0
  chunks.push(u64le(BigInt(symBytes.length)), symBytes);
  chunks.push(new Uint8Array([input.isBuy ? 1 : 0]));
  chunks.push(u64le(szUnits));
  chunks.push(new Uint8Array([input.reduceOnly ? 1 : 0]));
  chunks.push(new Uint8Array([isolated ? 1 : 0]));
  if (hasSlippage && slippageUnits !== null) {
    chunks.push(new Uint8Array([0])); // commission: Option<TxCommission> = None
    chunks.push(new Uint8Array([1]), u64le(slippageUnits)); // slippage: Some(u64)
  }
  chunks.push(u64le(input.nonce));
  chunks.push(accountBytes);
  chunks.push(new Uint8Array([domain]));

  const rawBytes = concatBytes(chunks);
  const base58SigningBytes = new Uint8Array(Buffer.from(base58Encode(rawBytes), "utf8"));

  const mObj: Record<string, unknown> = {
    c: sym,
    b: input.isBuy,
    sz: input.size.trim(),
    r: input.reduceOnly,
    i: isolated,
  };
  if (hasSlippage) mObj["slippage"] = slippageText;

  return {
    rawBytes,
    base58SigningBytes,
    wireAction: { m: mObj },
    nonceStr: input.nonce.toString(),
  };
}

/** Assembles the final JSON payload for `POST https://mainnet-api1.bulk.trade/api/v1/order`. */
export function buildBulkSignedOrderBody(
  prepared: Pick<BulkPreparedMarketOrder, "wireAction" | "nonceStr">,
  account: string,
  signatureBase58: string,
): Record<string, unknown> {
  return {
    actions: [prepared.wireAction],
    nonce: prepared.nonceStr,
    account,
    signer: account,
    signature: signatureBase58,
  };
}

/**
 * Builds Bulk's mainnet on-chain USDC vault deposit instruction (`disc = 2`).
 * Transfers `amountRaw` (6 decimals) from the owner's USDC ATA directly into Bulk's vault ATA
 * with zero token approvals.
 */
export async function bulkDepositIx(owner: Address, amountRaw: bigint): Promise<Ix> {
  if (amountRaw <= 0n) throw new RangeError("Bulk deposit amount must be positive");
  const ownerUsdcAta = await deriveAta(owner, BULK_USDC_MINT, TOKEN_PROGRAM);
  const data = new Uint8Array(9);
  data[0] = DEPOSIT_DISC;
  data.set(u64le(amountRaw), 1);
  return {
    programAddress: BULK_VAULT_PROGRAM_ID,
    accounts: [
      { address: owner, role: "ws" },
      { address: ownerUsdcAta, role: "w" },
      { address: BULK_VAULT_PDA, role: "r" },
      { address: BULK_USDC_MINT, role: "r" },
      { address: BULK_VAULT_TOKEN_ACCOUNT, role: "w" },
      { address: TOKEN_PROGRAM, role: "r" },
    ],
    data,
  };
}

/**
 * Builds Bulk's mainnet on-chain USDC withdrawal-intent instruction (`disc = 4`).
 * Signals a withdrawal request back to the owner's USDC ATA with zero token approvals.
 */
export async function bulkWithdrawIntentIx(owner: Address, amountRaw: bigint): Promise<Ix> {
  if (amountRaw <= 0n) throw new RangeError("Bulk withdraw amount must be positive");
  const ownerUsdcAta = await deriveAta(owner, BULK_USDC_MINT, TOKEN_PROGRAM);
  const data = new Uint8Array(9);
  data[0] = WITHDRAW_INTENT_DISC;
  data.set(u64le(amountRaw), 1);
  return {
    programAddress: BULK_VAULT_PROGRAM_ID,
    accounts: [
      { address: owner, role: "ws" },
      { address: ownerUsdcAta, role: "r" },
      { address: BULK_VAULT_PDA, role: "r" },
      { address: BULK_USDC_MINT, role: "r" },
      { address: BULK_VAULT_TOKEN_ACCOUNT, role: "r" },
    ],
    data,
  };
}
