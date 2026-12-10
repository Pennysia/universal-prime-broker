/**
 * SPL Token / Token-2022 token accounts read from their bytes (both programs share the
 * 165-byte base layout; Token-2022 adds the account-type byte 2 at offset 165, then TLV):
 *
 *   0 mint (32) · 32 owner (32) · 64 amount u64 · 72 delegate COption<Pubkey> (u32 tag + 32)
 *   108 state u8 (1 initialized, 2 frozen) · 109 is_native COption<u64> (u32 tag + 8)
 *   121 delegated_amount u64 · 129 close_authority COption<Pubkey> (u32 tag + 32)
 *
 * Anything that is not an initialized token account of one of the two programs is null; a
 * COption tag other than 0 or 1 makes the whole account unreadable (null), never "no delegate".
 */
import { type Address, getAddressDecoder } from "@solana/kit";
import { type Mint, type Raw, raw, mint as toMint } from "@upb/core/model/amount";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { AccountInfo } from "../types";

export const TOKEN_ACCOUNT_BASE = 165;
const ACCOUNT_TYPE_ACCOUNT = 2;

export interface TokenAccountState {
  program: Address;
  mint: Mint;
  owner: Address;
  amount: Raw;
  delegate: Address | null;
  delegatedAmount: Raw;
  closeAuthority: Address | null;
  frozen: boolean;
  /** Rent-exempt reserve for a native (wSOL) account; null otherwise. */
  nativeReserve: bigint | null;
}

const addressDecoder = getAddressDecoder();

function option<T>(data: Uint8Array, at: number, read: (from: number) => T): T | null | "bad" {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = view.getUint32(at, true);
  if (tag === 0) return null;
  return tag === 1 ? read(at + 4) : "bad";
}

export function decodeTokenAccount(info: AccountInfo | null): TokenAccountState | null {
  if (info === null) return null;
  if (info.owner !== TOKEN_PROGRAM && info.owner !== TOKEN_2022_PROGRAM) return null;
  const data = info.data;
  if (data.length < TOKEN_ACCOUNT_BASE) return null;
  if (info.owner === TOKEN_PROGRAM && data.length !== TOKEN_ACCOUNT_BASE) return null;
  if (data.length > TOKEN_ACCOUNT_BASE && data[TOKEN_ACCOUNT_BASE] !== ACCOUNT_TYPE_ACCOUNT) {
    return null;
  }
  const state = data[108];
  if (state !== 1 && state !== 2) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const key = (at: number) => addressDecoder.decode(data.subarray(at, at + 32));
  const delegate = option(data, 72, key);
  const native = option(data, 109, (at) => view.getBigUint64(at, true));
  const closeAuthority = option(data, 129, key);
  if (delegate === "bad" || native === "bad" || closeAuthority === "bad") return null;
  return {
    program: info.owner,
    mint: toMint(key(0)),
    owner: key(32),
    amount: raw(view.getBigUint64(64, true)),
    delegate,
    delegatedAmount: raw(view.getBigUint64(121, true)),
    closeAuthority,
    frozen: state === 2,
    nativeReserve: native,
  };
}
