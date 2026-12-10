/**
 * Test-only builders for the report tests (imported only from *.test.ts): JSON-RPC answers for
 * constructed transactions, signature rows and mint accounts, and a real RPC client over a
 * fake fetch. Every address and signature here is made up; nothing is a capture. They take
 * the testkit's doubles as arguments, since non-test files may not import @upb/testkit.
 */
import { secretUrl } from "@upb/config/secret";
import { type Mint, mint } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { createRpc } from "@upb/solana/rpc/client";
import type { Rpc } from "@upb/solana/types";

export const SOL = mint("So11111111111111111111111111111111111111112");
export const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export { TOKEN_2022_PROGRAM, TOKEN_PROGRAM };
/** Raydium CPMM: a labelled venue. */
export const VENUE = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";

/** A deterministic made-up address from one byte. */
export function addressOf(n: number): string {
  return base58Encode(new Uint8Array(32).fill(n));
}

export function mintOf(n: number): Mint {
  return mint(addressOf(n));
}

/** A deterministic made-up 64-byte signature. */
export function signatureOf(n: number): string {
  return base58Encode(new Uint8Array(64).fill(n));
}

export const WALLET = addressOf(201);
export const OTHER = addressOf(202);
export const POOL = addressOf(203);

export interface TxSpec {
  signature: string;
  blockTimeS: number | null;
  slot?: number;
  wallet?: string;
  /** Which key signs and pays; the wallet by default. */
  payer?: string;
  sell: { mint: Mint; raw: bigint; decimals?: number } | null;
  buy: { mint: Mint; raw: bigint; decimals?: number } | null;
  pool?: string;
  failed?: boolean;
  fee?: number;
}

const RENT = 2_039_280;
const START = 10_000_000_000;

function tokenRow(index: number, m: Mint, owner: string, amount: bigint, decimals: number) {
  return {
    accountIndex: index,
    mint: m,
    owner,
    programId: TOKEN_PROGRAM,
    uiTokenAmount: { amount: amount.toString(), decimals, uiAmount: null, uiAmountString: "" },
  };
}

/**
 * A jsonParsed getTransaction result for one wallet swap through one pool: the wallet pays
 * `sell` (SOL as lamports, a token from its token account) and receives `buy`. A null side
 * makes a plain transfer (or no change at all).
 */
export function rawSwapTx(spec: TxSpec): unknown {
  const wallet = spec.wallet ?? WALLET;
  const payer = spec.payer ?? wallet;
  const pool = spec.pool ?? POOL;
  const fee = spec.fee ?? 5_000;
  const keys = [
    { pubkey: payer, signer: true, writable: true },
    { pubkey: addressOf(211), signer: false, writable: true },
    { pubkey: addressOf(212), signer: false, writable: true },
    { pubkey: pool, signer: false, writable: true },
    { pubkey: addressOf(214), signer: false, writable: true },
    { pubkey: addressOf(215), signer: false, writable: true },
    { pubkey: VENUE, signer: false, writable: false },
  ];
  if (payer !== wallet) keys.push({ pubkey: wallet, signer: false, writable: true });
  const walletIndex = keys.findIndex((k) => k.pubkey === wallet);
  const pre = keys.map(() => RENT);
  const post = keys.map(() => RENT);
  pre[0] = START;
  post[0] = START - fee;
  // The pool holds SOL for the SOL side of a swap.
  pre[3] = START;
  post[3] = START;
  if (walletIndex !== 0) {
    pre[walletIndex] = START;
    post[walletIndex] = START;
  }
  const preTokens: unknown[] = [];
  const postTokens: unknown[] = [];
  const { sell, buy } = spec;
  if (sell !== null && sell.mint === SOL) {
    post[walletIndex] = (post[walletIndex] ?? 0) - Number(sell.raw);
    post[3] = (post[3] ?? 0) + Number(sell.raw);
  } else if (sell !== null) {
    const d = sell.decimals ?? 6;
    preTokens.push(tokenRow(1, sell.mint, wallet, sell.raw + 1_000n, d));
    postTokens.push(tokenRow(1, sell.mint, wallet, 1_000n, d));
    preTokens.push(tokenRow(4, sell.mint, pool, 10n ** 12n, d));
    postTokens.push(tokenRow(4, sell.mint, pool, 10n ** 12n + sell.raw, d));
  }
  if (buy !== null && buy.mint === SOL) {
    post[walletIndex] = (post[walletIndex] ?? 0) + Number(buy.raw);
    post[3] = (post[3] ?? 0) - Number(buy.raw);
  } else if (buy !== null) {
    const d = buy.decimals ?? 6;
    preTokens.push(tokenRow(2, buy.mint, wallet, 0n, d));
    postTokens.push(tokenRow(2, buy.mint, wallet, buy.raw, d));
    preTokens.push(tokenRow(5, buy.mint, pool, 10n ** 12n, d));
    postTokens.push(tokenRow(5, buy.mint, pool, 10n ** 12n - buy.raw, d));
  }
  return {
    slot: spec.slot ?? 300_000_000,
    blockTime: spec.blockTimeS,
    version: 0,
    transaction: {
      signatures: [spec.signature],
      message: {
        accountKeys: keys.map((k) => ({ ...k, source: "transaction" })),
        instructions: [
          { programId: VENUE, accounts: keys.slice(0, 6).map((k) => k.pubkey), data: "1" },
        ],
        recentBlockhash: addressOf(220),
      },
    },
    meta: {
      err: spec.failed === true ? { InstructionError: [0, { Custom: 1 }] } : null,
      fee,
      preBalances: pre,
      postBalances: post,
      preTokenBalances: preTokens,
      postTokenBalances: postTokens,
      innerInstructions: [],
      logMessages: [],
      status: spec.failed === true ? { Err: {} } : { Ok: null },
    },
  };
}

/** A getSignaturesForAddress row. */
export function signatureRow(signature: string, blockTimeS: number | null, failed = false) {
  return {
    signature,
    slot: 300_000_000,
    blockTime: blockTimeS,
    err: failed ? { InstructionError: [0, { Custom: 1 }] } : null,
    memo: null,
    confirmationStatus: "finalized",
  };
}

/** Mint account bytes: 82-byte base, or a Token-2022 mint with the given extension ids. */
export function mintData(decimals: number, extensions: readonly number[] = []): Uint8Array {
  const size = extensions.length === 0 ? 82 : 166 + extensions.length * 8;
  const data = new Uint8Array(size);
  data[44] = decimals;
  data[45] = 1;
  if (extensions.length > 0) {
    data[165] = 1;
    const view = new DataView(data.buffer);
    extensions.forEach((id, i) => {
      view.setUint16(166 + i * 8, id, true);
      view.setUint16(168 + i * 8, 4, true);
    });
  }
  return data;
}

/** A getMultipleAccounts entry for a mint (base64). */
export function mintAccount(
  decimals: number,
  program: string = TOKEN_PROGRAM,
  extensions: number[] = [],
) {
  const data = mintData(decimals, extensions);
  return {
    lamports: 1_461_600,
    owner: program,
    data: [Buffer.from(data).toString("base64"), "base64"],
    executable: false,
    rentEpoch: 0,
    space: data.length,
  };
}

/** The real RPC client over a fake JSON-RPC fetch. */
export function testRpc(fetch: FetchFn, deps: { clock: Clock; log: Logger; timers: Timers }): Rpc {
  return createRpc({ url: secretUrl("https://rpc.test"), fetch, ...deps });
}
