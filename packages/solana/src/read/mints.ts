/**
 * Mint screening for the report (design 5.2): one getMultipleAccounts for every mint, then
 * decimals, program and Token-2022 extensions read from the account bytes. The extension TLV
 * starts at byte 166 (165-byte padded base, then the account-type byte). A mint whose
 * extensions change the amount, its meaning or who controls it is `unsupported_token`; so is
 * any extension we have not reviewed, and any TLV we cannot read (fail closed).
 */
import { type Address, address, getAddressDecoder } from "@solana/kit";
import { MAX_DECIMALS, type Mint } from "@upb/core/model/amount";
import { extensionVerdict, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { AccountInfo, Rpc } from "../types";

export const MINT_SIZE = 82;
/** Token-2022: base padded to an account's 165 bytes, then the account type (1 = mint). */
export const ACCOUNT_TYPE_OFFSET = 165;
export const TLV_OFFSET = 166;
const ACCOUNT_TYPE_MINT = 1;

export interface MintInfo {
  mint: Mint;
  decimals: number;
  program: "spl-token" | "token-2022";
  /** Extension ids in TLV order (Token-2022 only). */
  extensions: number[];
  freezeAuthority: Address | null;
}

export type MintScreen =
  | { ok: true; info: MintInfo }
  | {
      ok: false;
      reason: "not_found" | "not_a_mint" | "unsupported_token";
      /** For unsupported_token: the refused extension and why. */
      refused: { name: string; why: string } | null;
    };

const addressDecoder = getAddressDecoder();

/** Extension ids from a Token-2022 mint's TLV, or null when the TLV is malformed. */
export function readExtensions(data: Uint8Array): number[] | null {
  if (data.length === MINT_SIZE) return [];
  if (data.length < TLV_OFFSET || data[ACCOUNT_TYPE_OFFSET] !== ACCOUNT_TYPE_MINT) return null;
  for (let i = MINT_SIZE; i < ACCOUNT_TYPE_OFFSET; i++) if (data[i] !== 0) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const ids: number[] = [];
  let at = TLV_OFFSET;
  while (at + 4 <= data.length) {
    const id = view.getUint16(at, true);
    const length = view.getUint16(at + 2, true);
    if (id === 0) break; // Uninitialized: the rest is padding.
    if (at + 4 + length > data.length) return null;
    ids.push(id);
    at += 4 + length;
  }
  return ids;
}

export function screenMint(mint: Mint, account: AccountInfo | null): MintScreen {
  const fail = (reason: "not_found" | "not_a_mint") => ({
    ok: false as const,
    reason,
    refused: null,
  });
  if (account === null) return fail("not_found");
  const program =
    account.owner === TOKEN_PROGRAM
      ? "spl-token"
      : account.owner === TOKEN_2022_PROGRAM
        ? "token-2022"
        : null;
  const data = account.data;
  if (program === null || data.length < MINT_SIZE || data[45] !== 1) return fail("not_a_mint");
  if (program === "spl-token" && data.length !== MINT_SIZE) return fail("not_a_mint");
  const decimals = data[44] ?? 255;
  if (decimals > MAX_DECIMALS) {
    return {
      ok: false,
      reason: "unsupported_token",
      refused: { name: "decimals", why: "more than 18 decimals" },
    };
  }
  const extensions = program === "spl-token" ? [] : readExtensions(data);
  if (extensions === null) {
    return {
      ok: false,
      reason: "unsupported_token",
      refused: { name: "TLV", why: "extension data unreadable" },
    };
  }
  for (const id of extensions) {
    const verdict = extensionVerdict(id);
    if (verdict !== null) {
      return {
        ok: false,
        reason: "unsupported_token",
        refused: { name: verdict.name, why: verdict.refused },
      };
    }
  }
  const hasFreeze = new DataView(data.buffer, data.byteOffset).getUint32(46, true) === 1;
  return {
    ok: true,
    info: {
      mint,
      decimals,
      program,
      extensions,
      freezeAuthority: hasFreeze ? addressDecoder.decode(data.subarray(50, 82)) : null,
    },
  };
}

/** Screens every distinct mint with one getMultipleAccounts (chunked by the reader). */
export async function screenMints(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  mints: readonly Mint[],
): Promise<Map<Mint, MintScreen>> {
  const unique = [...new Set(mints)];
  const accounts = await rpc.getMultipleAccounts(unique.map((m) => address(m)));
  return new Map(unique.map((m, i) => [m, screenMint(m, accounts[i] ?? null)]));
}
