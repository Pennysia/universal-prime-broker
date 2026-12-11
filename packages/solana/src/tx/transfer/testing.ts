/** Test helpers for transfer suites: mint account and simulation builders. */
import { type Address, getCompiledTransactionMessageDecoder } from "@solana/kit";
import { lamports } from "@upb/core/model/amount";
import { TOKEN_2022_PROGRAM } from "../../constants";
import type { AccountInfo, SimResult, TokenBalance } from "../../types";
import { decodeTokenAccount } from "../token-account";

export function makeMintAccount(
  addr: Address,
  program: Address,
  decimals: number,
  extensions: readonly { id: number; body: Uint8Array }[] = [],
): AccountInfo {
  const isT22 = program === TOKEN_2022_PROGRAM && extensions.length > 0;
  const tlvLen = extensions.reduce((sum, e) => sum + 4 + e.body.length, 0);
  const data = new Uint8Array(isT22 ? 166 + tlvLen : 82);
  data[44] = decimals;
  data[45] = 1;
  if (isT22) {
    data[165] = 1;
    const view = new DataView(data.buffer);
    let at = 166;
    for (const ext of extensions) {
      view.setUint16(at, ext.id, true);
      view.setUint16(at + 2, ext.body.length, true);
      data.set(ext.body, at + 4);
      at += 4 + ext.body.length;
    }
  }
  return {
    address: addr,
    lamports: lamports(1_461_600n),
    owner: program,
    data,
    executable: false,
    space: BigInt(data.length),
  };
}

export function makeTransferSim(
  message: Uint8Array,
  pre: ReadonlyMap<Address, AccountInfo | null>,
  post: ReadonlyMap<Address, AccountInfo | null>,
  requested: readonly Address[],
  fee: bigint | null,
  overrides: Partial<SimResult> = {},
): SimResult {
  const decoded = getCompiledTransactionMessageDecoder().decode(message);
  const keys = [...decoded.staticAccounts];
  const lamportList = (w: ReadonlyMap<Address, AccountInfo | null>) =>
    keys.map((k) => lamports(w.get(k)?.lamports ?? 0n));
  const tokens = (w: ReadonlyMap<Address, AccountInfo | null>): TokenBalance[] =>
    keys.flatMap((k, accountIndex) => {
      const state = decodeTokenAccount(w.get(k) ?? null);
      if (state === null) return [];
      return [
        {
          accountIndex,
          mint: state.mint,
          owner: state.owner,
          programId: state.program,
          amount: state.amount,
          decimals: 6,
        },
      ];
    });
  return {
    err: null,
    logs: [],
    unitsConsumed: 2_500n,
    balances: {
      accountKeys: keys,
      preLamports: lamportList(pre),
      postLamports: lamportList(post),
      preTokens: tokens(pre),
      postTokens: tokens(post),
      fee: fee === null ? null : lamports(fee),
    },
    accounts: requested.map((a) => post.get(a) ?? null),
    inner: [],
    ...overrides,
  };
}
