/**
 * Raydium `POST /transaction/swap-base-in` → one swap instruction (design 3.5, risk R7). The
 * Trade API returns whole signed-later transactions, not instructions, so we take the one we
 * get apart: decode the v0 message, resolve its lookup tables from the chain (never from
 * Raydium), and keep exactly one router swap. Compute-budget instructions and associated
 * token account creates are discarded (the composer writes its own); any other instruction,
 * a second transaction, a second signer or a legacy message is refused. The swap must be
 * `swap base in` on Raydium's router, signed by the taker alone, spend our amount from the
 * taker's input account, deliver to the taker's output account, and carry the compute's own
 * minimum.
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import type { AccountRole, Ix, Rpc } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { asRecord, decodeBase64, onlyTakerSigns, readU64, startsWith } from "../instruction";
import { MAX_LOOKUP_TABLES } from "../route";
import type { RaydiumCompute } from "./compute";
import {
  RAYDIUM_CLOSE_WSOL,
  RAYDIUM_ROUTER,
  RAYDIUM_WRAP_SOL,
  SWAP_BASE_IN,
  SWAP_BASE_IN_ACCOUNTS,
  SWAP_BASE_IN_DATA,
} from "./program";

/** A serialised transaction is at most 1,232 bytes. */
const MAX_TRANSACTION_BYTES = 1_232;

export interface RaydiumSwap {
  swap: Ix;
  lookupTables: Address[];
  quotedOut: Raw;
  providerMin: Raw;
}

export type RaydiumDecompose =
  | { ok: true; parts: RaydiumSwap }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): RaydiumDecompose => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/**
 * The body we send: the compute envelope back as is, our accounts, no referrer.
 * When selling native SOL, pass `wrapSol: true` (omitting `inputAccount`) so Raydium builds
 * even for wallets with no pre-existing wSOL ATA; our decomposer discards Raydium's wrap/close
 * helpers and our composer wraps/unwraps around Lighthouse guards.
 */
export function raydiumTransactionBody(
  taker: Address,
  accounts: TakerAccounts,
  envelope: unknown,
  sellIsSol = false,
) {
  return {
    // Required by the API; the composer discards Raydium's compute-budget instructions.
    computeUnitPriceMicroLamports: "1000",
    swapResponse: envelope,
    txVersion: "V0",
    wallet: taker,
    wrapSol: sellIsSol,
    unwrapSol: false,
    ...(sellIsSol ? {} : { inputAccount: accounts.source }),
    outputAccount: accounts.destination,
  };
}

/** The one transaction's bytes; null when there is not exactly one or it is malformed. */
function onlyTransaction(json: unknown): RaydiumDecompose | Uint8Array {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["success"] !== true) {
    const msg = body["msg"];
    return bad(typeof msg === "string" && /^[A-Z_]{1,40}$/.test(msg) ? `msg_${msg}` : "failed");
  }
  const data = body["data"];
  if (!Array.isArray(data) || data.length === 0) return bad("data");
  if (data.length > 1) return { ok: false, status: "unavailable", reason: "multi_transaction" };
  const bytes = decodeBase64(asRecord(data[0])?.["transaction"], MAX_TRANSACTION_BYTES);
  return bytes ?? bad("transaction");
}

type Decoded = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
type V0 = Extract<Decoded, { version: 0 }>;

function decode(bytes: Uint8Array): Decoded | null {
  try {
    const tx = getTransactionDecoder().decode(bytes);
    if (Object.keys(tx.signatures).length !== 1) return null;
    return getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  } catch {
    return null;
  }
}

interface Key {
  address: Address;
  role: AccountRole;
}

/** Static keys with their header roles, then loaded writable, then loaded readonly (H6). */
async function resolveKeys(
  message: V0,
  reads: Pick<Rpc, "getMultipleAccounts">,
): Promise<{ keys: Key[]; tables: Address[] } | RaydiumDecompose> {
  const { header, staticAccounts } = message;
  const signers = header.numSignerAccounts;
  const writableSigners = signers - header.numReadonlySignerAccounts;
  const writableEnd = staticAccounts.length - header.numReadonlyNonSignerAccounts;
  const keys: Key[] = staticAccounts.map((address, i) => {
    const signer = i < signers;
    const writable = signer ? i < writableSigners : i < writableEnd;
    return { address, role: signer ? (writable ? "ws" : "rs") : writable ? "w" : "r" };
  });
  const lookups = message.addressTableLookups ?? [];
  if (lookups.length > MAX_LOOKUP_TABLES) return bad("lookup_tables");
  const tables = lookups.map((l) => l.lookupTableAddress);
  if (tables.length === 0) return { keys, tables };
  let resolved: Awaited<ReturnType<typeof fetchLookupTables>>;
  try {
    resolved = await fetchLookupTables(reads, tables);
  } catch {
    return { ok: false, status: "unavailable", reason: "lookup_table_read" };
  }
  const writable: Key[] = [];
  const readonly: Key[] = [];
  for (const [i, lookup] of lookups.entries()) {
    const table = resolved[i];
    if (table === null || table === undefined) {
      return { ok: false, status: "unavailable", reason: "lookup_table_missing" };
    }
    for (const [indexes, into, role] of [
      [lookup.writableIndexes, writable, "w"],
      [lookup.readonlyIndexes, readonly, "r"],
    ] as const) {
      for (const index of indexes) {
        const address = table.addresses[index];
        if (address === undefined) return bad("lookup_index");
        into.push({ address, role });
      }
    }
  }
  return { keys: [...keys, ...writable, ...readonly], tables };
}

/** Router SOL wrap/close helpers emitted when `wrapSol: true`; our composer writes its own. */
function isDiscardableRouterSolWrap(data: Uint8Array): boolean {
  return (
    (data.length === RAYDIUM_WRAP_SOL.length && data[0] === RAYDIUM_WRAP_SOL.tag) ||
    (data.length === RAYDIUM_CLOSE_WSOL.length && data[0] === RAYDIUM_CLOSE_WSOL.tag)
  );
}

/** Instructions we drop: the composer writes its own budget and account creates. */
function discardable(program: Address, data: Uint8Array): boolean {
  if (program === COMPUTE_BUDGET_PROGRAM) return true;
  // Associated Token Account: Create (empty or 0) and CreateIdempotent (1).
  return (
    program === ATA_PROGRAM && (data.length === 0 || (data.length === 1 && (data[0] ?? 2) <= 1))
  );
}

function checkSwap(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
  compute: RaydiumCompute,
): string | null {
  const { data } = swap;
  if (!startsWith(data, SWAP_BASE_IN)) return "swap_discriminator";
  const extra = data.length - SWAP_BASE_IN_DATA.fixedLength;
  // One hop: no price limit, or one u128 limit for a CLMM hop.
  if (extra !== 0 && extra !== SWAP_BASE_IN_DATA.priceLimitBytes) return "swap_data_length";
  if (readU64(data, SWAP_BASE_IN_DATA.amountIn) !== request.amount) return "swap_amount";
  if (readU64(data, SWAP_BASE_IN_DATA.minimumOut) !== compute.providerMin) return "swap_minimum";
  const at = (i: number) => swap.accounts[i]?.address;
  const A = SWAP_BASE_IN_ACCOUNTS;
  if (
    at(A.tokenProgram) !== TOKEN_PROGRAM ||
    at(A.token2022Program) !== TOKEN_2022_PROGRAM ||
    at(A.associatedTokenProgram) !== ATA_PROGRAM ||
    at(A.systemProgram) !== SYSTEM_PROGRAM
  ) {
    return "swap_programs";
  }
  if (at(A.wallet) !== accounts.taker || swap.accounts[A.wallet]?.role !== "ws") {
    return "swap_wallet";
  }
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  if (at(A.inputAccount) !== accounts.source) return "swap_source";
  if (at(A.outputAccount) !== accounts.destination) return "swap_destination";
  if (at(A.firstHopOutput) !== accounts.destination) return "swap_hop_output";
  return null;
}

export async function decomposeRaydium(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
  compute: RaydiumCompute,
  reads: Pick<Rpc, "getMultipleAccounts">,
): Promise<RaydiumDecompose> {
  const bytes = onlyTransaction(json);
  if (!(bytes instanceof Uint8Array)) return bytes;
  const message = decode(bytes);
  if (message === null) return bad("transaction");
  if (message.version !== 0) return bad("message_version");
  if (message.header.numSignerAccounts !== 1 || message.staticAccounts[0] !== accounts.taker) {
    return bad("signer");
  }
  const resolved = await resolveKeys(message, reads);
  if (!("keys" in resolved)) return resolved;
  const { keys, tables } = resolved;

  let swap: Ix | null = null;
  for (const compiled of message.instructions) {
    const program = keys[compiled.programAddressIndex]?.address;
    const data = new Uint8Array(compiled.data ?? []);
    if (program === undefined) return bad("program_index");
    if (program !== RAYDIUM_ROUTER) {
      if (discardable(program, data)) continue;
      return bad("unexpected_instruction");
    }
    if (request.sell === WSOL_MINT && isDiscardableRouterSolWrap(data)) continue;
    if (swap !== null) return bad("second_swap");
    const metas: Key[] = [];
    for (const index of compiled.accountIndices ?? []) {
      const key = keys[index];
      if (key === undefined) return bad("account_index");
      metas.push(key);
    }
    swap = { programAddress: program, accounts: metas, data };
  }
  if (swap === null) return bad("swap_instruction");
  const refused = checkSwap(swap, request, accounts, compute);
  if (refused !== null) return bad(refused);
  return {
    ok: true,
    parts: { swap, lookupTables: tables, quotedOut: compute.out, providerMin: compute.providerMin },
  };
}
