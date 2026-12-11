/**
 * Hashflow Solana `trade` instruction encoder (hashflow/NOTES.md): encodes the 145-byte Anchor
 * instruction and derives its 14 accounts in IDL order (payer = trader = taker, taker ATAs,
 * pool ATAs, and the `trade_receipt` and `trade_rent_payer` PDAs). SPL Token mints only: the
 * program accepts a single `tokenProgram` account, so Token-2022 mints are refused.
 */
import { type Address, address, getProgramDerivedAddress } from "@solana/kit";
import { type Mint, type Raw, U64_MAX } from "@upb/core/model/amount";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { Ix } from "@upb/solana/types";
import { associatedTokenAddress, type TakerAccounts, tokenProgramOf } from "../accounts";
import { onlyTakerSigns } from "../instruction";
import {
  HASHFLOW_PROGRAM,
  TRADE,
  TRADE_ACCOUNTS,
  TRADE_DATA,
  TRADE_RECEIPT_SEED,
  TRADE_RENT_PAYER_SEED,
} from "./program";

const utf8 = new TextEncoder();
const RECEIPT_SEED_BYTES = utf8.encode(TRADE_RECEIPT_SEED);
const RENT_PAYER_SEED_BYTES = utf8.encode(TRADE_RENT_PAYER_SEED);

export interface TradeDataArgs {
  txid: Uint8Array;
  tokenFromAmount: Raw;
  tokenToAmount: Raw;
  quoteExpirySec: bigint;
  signature: Uint8Array;
  recoveryId: 0 | 1;
  effectiveTokenFromAmount: Raw;
}

export interface TradeInstructionArgs extends TradeDataArgs {
  sell: Mint;
  buy: Mint;
  pool: Address;
}

function checkU64(value: bigint, name: string): void {
  if (value < 0n || value > U64_MAX) throw new RangeError(`hashflow trade: ${name} out of u64`);
}

/** PDA `["trade_receipt", txid]` under HASHFLOW_PROGRAM. */
export async function deriveTradeReceipt(txid: Uint8Array): Promise<Address> {
  if (txid.length !== 32) throw new RangeError("hashflow trade: txid must be 32 bytes");
  const [pda] = await getProgramDerivedAddress({
    programAddress: HASHFLOW_PROGRAM,
    seeds: [RECEIPT_SEED_BYTES, txid],
  });
  return pda;
}

/** PDA `["trade_rent_payer"]` under HASHFLOW_PROGRAM. */
export async function deriveTradeRentPayer(): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: HASHFLOW_PROGRAM,
    seeds: [RENT_PAYER_SEED_BYTES],
  });
  return pda;
}

/** Encodes the 145-byte `trade` data payload in Anchor IDL order. */
export function encodeTradeData(args: TradeDataArgs): Uint8Array {
  if (args.txid.length !== 32) throw new RangeError("hashflow trade: txid must be 32 bytes");
  if (args.signature.length !== 64) {
    throw new RangeError("hashflow trade: signature must be 64 bytes");
  }
  if (args.recoveryId !== 0 && args.recoveryId !== 1) {
    throw new RangeError("hashflow trade: recoveryId must be 0 or 1");
  }
  checkU64(args.tokenFromAmount, "tokenFromAmount");
  checkU64(args.tokenToAmount, "tokenToAmount");
  checkU64(args.quoteExpirySec, "quoteExpirySec");
  checkU64(args.effectiveTokenFromAmount, "effectiveTokenFromAmount");
  if (args.effectiveTokenFromAmount <= 0n) {
    throw new RangeError("hashflow trade: effectiveTokenFromAmount must be positive");
  }
  if (args.effectiveTokenFromAmount > args.tokenFromAmount) {
    throw new RangeError("hashflow trade: effectiveTokenFromAmount exceeds tokenFromAmount");
  }
  if (args.tokenToAmount <= 0n) {
    throw new RangeError("hashflow trade: tokenToAmount must be positive");
  }

  const out = new Uint8Array(TRADE_DATA.length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  out.set(TRADE, 0);
  out.set(args.txid, TRADE_DATA.txid);
  view.setBigUint64(TRADE_DATA.tokenFromAmount, args.tokenFromAmount, true);
  view.setBigUint64(TRADE_DATA.tokenToAmount, args.tokenToAmount, true);
  view.setBigUint64(TRADE_DATA.quoteExpiry, args.quoteExpirySec, true);
  out.set(args.signature, TRADE_DATA.signature);
  out[TRADE_DATA.recoveryId] = args.recoveryId;
  // Taker guide 5b: minTokenFromAmount is always 0.
  view.setBigUint64(TRADE_DATA.minTokenFromAmount, 0n, true);
  view.setBigUint64(TRADE_DATA.effectiveTokenFromAmount, args.effectiveTokenFromAmount, true);
  return out;
}

/** True when both mints are reviewed SPL Token mints (Token-2022 is refused). */
export function isSplTokenPair(sell: Mint, buy: Mint): boolean {
  return tokenProgramOf(sell) === TOKEN_PROGRAM && tokenProgramOf(buy) === TOKEN_PROGRAM;
}

/** Builds the single Hashflow `trade` Ix; returns null when either mint is not SPL Token. */
export async function buildTradeInstruction(
  args: TradeInstructionArgs,
  accounts: TakerAccounts,
): Promise<Ix | null> {
  if (!isSplTokenPair(args.sell, args.buy)) return null;
  const data = encodeTradeData(args);
  const [tradeReceipt, tradeRentPayer, tokenFromPoolAccount, tokenToPoolAccount] =
    await Promise.all([
      deriveTradeReceipt(args.txid),
      deriveTradeRentPayer(),
      associatedTokenAddress(args.pool, args.sell, TOKEN_PROGRAM),
      associatedTokenAddress(args.pool, args.buy, TOKEN_PROGRAM),
    ]);
  const ixAccounts: Ix["accounts"] = [
    { address: accounts.taker, role: "ws" },
    { address: accounts.taker, role: "rs" },
    { address: address(args.sell), role: "r" },
    { address: address(args.buy), role: "r" },
    { address: args.pool, role: "r" },
    { address: tradeReceipt, role: "w" },
    { address: accounts.source, role: "w" },
    { address: tokenFromPoolAccount, role: "w" },
    { address: accounts.destination, role: "w" },
    { address: tokenToPoolAccount, role: "w" },
    { address: tradeRentPayer, role: "w" },
    { address: SYSTEM_PROGRAM, role: "r" },
    { address: TOKEN_PROGRAM, role: "r" },
    { address: ATA_PROGRAM, role: "r" },
  ];
  if (ixAccounts.length !== TRADE_ACCOUNTS.count) {
    throw new Error("hashflow trade: account count mismatch");
  }
  const ix: Ix = { programAddress: HASHFLOW_PROGRAM, accounts: ixAccounts, data };
  if (!onlyTakerSigns(ix, accounts.taker)) {
    throw new Error("hashflow trade: unexpected signer");
  }
  return ix;
}
