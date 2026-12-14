/**
 * Shared fail-closed Solana v0 VersionedTransaction decompiler & swap extractor for meta-routers
 * and cross-chain/intent providers (LI.FI, deBridge, etc.) that return serialized v0 transactions.
 * Enforces single-signer = taker, zero standing approvals, allowlisted router/AMM programs, and
 * resolved Address Lookup Tables.
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import { DIRECT_AMM_RULES } from "@upb/solana/amm/registry";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import type { AccountRole, Ix, Rpc, SwapProgramRule } from "@upb/solana/types";
import type { TakerAccounts } from "./accounts";
import { DFLOW_RULES } from "./dflow/rules";
import type { ProviderFailure } from "./http-source";
import { hexBytes, onlyTakerSigns } from "./instruction";
import { JUPITER_PROGRAM } from "./jupiter/program";
import { JUPITER_RULES } from "./jupiter/rules";
import { OKX_RULES } from "./okx/rules";
import { RAYDIUM_RULES } from "./raydium/rules";
import { MAX_LOOKUP_TABLES } from "./route";
import { TITAN_RULES } from "./titan/rules";

export const MAX_V0_TX_BYTES = 1_232;

/** Verified Jupiter v6 discriminators used by meta-routers (deBridge, Rubic, Rango, RocketX). */
const JUPITER_META_RULE: SwapProgramRule = Object.freeze({
  program: JUPITER_PROGRAM,
  label: "Jupiter",
  discriminators: [
    ...(JUPITER_RULES[0]?.discriminators ?? []),
    {
      bytes: hexBytes("e517cb977ae3ad2a"),
      name: "route",
      source:
        "Jupiter v6 IDL on JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 (sha256('global:route')[0..8]), verified live via deBridge/Rubic/RocketX 2026-12-14",
    },
    {
      bytes: hexBytes("c1209b3341d69c81"),
      name: "shared_accounts_route",
      source:
        "Jupiter v6 IDL on JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 (sha256('global:shared_accounts_route')[0..8]), verified 2026-12-14",
    },
  ],
});

/** Union of verified atomic Solana router & direct AMM allowlist rules. */
export const ATOMIC_ROUTER_RULES: readonly SwapProgramRule[] = Object.freeze([
  JUPITER_META_RULE,
  ...TITAN_RULES,
  ...DFLOW_RULES,
  ...RAYDIUM_RULES,
  ...OKX_RULES,
  ...DIRECT_AMM_RULES,
]);

/** Deduplicated set of allowlisted swap program addresses. */
export const ATOMIC_SWAP_PROGRAMS: ReadonlySet<Address> = new Set(
  ATOMIC_ROUTER_RULES.map((r) => r.program),
);

interface ResolvedKey {
  address: Address;
  role: AccountRole;
}

type DecodedMessage = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
type V0Message = Extract<DecodedMessage, { version: 0 }>;

export interface ExtractedV0Swap {
  readonly swap: Ix;
  readonly lookupTables: Address[];
}

export type V0ExtractResult =
  | { readonly ok: true; readonly extracted: ExtractedV0Swap }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const bad = (reason: string): V0ExtractResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/** Strict `0x`-optional hex decoder with explicit byte bound (returns null on invalid hex). */
export function decodeHexBytes(value: string, maxBytes: number): Uint8Array | null {
  const clean = value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value;
  if (clean.length === 0 || clean.length % 2 !== 0 || clean.length / 2 > maxBytes) return null;
  if (!/^[0-9a-fA-F]+$/.test(clean)) return null;
  return new Uint8Array(Buffer.from(clean, "hex"));
}

function decodeTx(bytes: Uint8Array): { message: DecodedMessage; sigCount: number } | null {
  try {
    const tx = getTransactionDecoder().decode(bytes);
    const sigCount = Object.keys(tx.signatures).length;
    const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    return { message, sigCount };
  } catch {
    return null;
  }
}

async function resolveKeys(
  message: V0Message,
  rpc: Pick<Rpc, "getMultipleAccounts">,
): Promise<{ keys: ResolvedKey[]; tables: Address[] } | V0ExtractResult> {
  const { header, staticAccounts } = message;
  const signers = header.numSignerAccounts;
  const writableSigners = signers - header.numReadonlySignerAccounts;
  const writableEnd = staticAccounts.length - header.numReadonlyNonSignerAccounts;
  const keys: ResolvedKey[] = staticAccounts.map((addr, i) => {
    const signer = i < signers;
    const writable = signer ? i < writableSigners : i < writableEnd;
    return { address: addr, role: signer ? (writable ? "ws" : "rs") : writable ? "w" : "r" };
  });
  const lookups = message.addressTableLookups ?? [];
  if (lookups.length > MAX_LOOKUP_TABLES) return bad("lookup_tables");
  const tables = lookups.map((l) => l.lookupTableAddress);
  if (tables.length === 0) return { keys, tables };
  let resolved: Awaited<ReturnType<typeof fetchLookupTables>>;
  try {
    resolved = await fetchLookupTables(rpc, tables);
  } catch {
    return { ok: false, status: "unavailable", reason: "lookup_table_read" };
  }
  const writable: ResolvedKey[] = [];
  const readonly: ResolvedKey[] = [];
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
        const addr = table.addresses[index];
        if (addr === undefined) return bad("lookup_index");
        into.push({ address: addr, role });
      }
    }
  }
  return { keys: [...keys, ...writable, ...readonly], tables };
}

/**
 * Discards only ComputeBudget, taker-owned ATA creates, and taker WSOL wrap/unwrap instructions
 * (System transfer into taker's own ATA, SyncNative = 17, or CloseAccount = 9 refunding taker).
 * Foreign transfers, delegates (Approve = 4 / ApproveChecked = 13), and SetAuthority (6) fail closed.
 */
function isDiscardablePrelude(ix: Ix, accounts: TakerAccounts): boolean {
  if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) return true;
  if (ix.programAddress === ATA_PROGRAM) {
    const createOk = ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] ?? 2) <= 1);
    return (
      createOk &&
      ix.accounts[0]?.address === accounts.taker &&
      ix.accounts[2]?.address === accounts.taker
    );
  }
  if (ix.programAddress === SYSTEM_PROGRAM) {
    // SystemProgram::Transfer discriminator is u32 LE = 2; allow only funding taker's own WSOL ATA.
    const isTransfer =
      ix.data.length === 12 &&
      ix.data[0] === 2 &&
      ix.data[1] === 0 &&
      ix.data[2] === 0 &&
      ix.data[3] === 0;
    return (
      isTransfer &&
      ix.accounts[0]?.address === accounts.taker &&
      (ix.accounts[1]?.address === accounts.source ||
        ix.accounts[1]?.address === accounts.destination)
    );
  }
  if (ix.programAddress === TOKEN_PROGRAM || ix.programAddress === TOKEN_2022_PROGRAM) {
    const tag = ix.data[0];
    // SyncNative (17) on taker's own ATA
    if (
      tag === 17 &&
      ix.data.length === 1 &&
      (ix.accounts[0]?.address === accounts.source ||
        ix.accounts[0]?.address === accounts.destination)
    ) {
      return true;
    }
    // CloseAccount (9) refunding exclusively to taker
    if (
      tag === 9 &&
      ix.data.length === 1 &&
      ix.accounts[1]?.address === accounts.taker &&
      ix.accounts[2]?.address === accounts.taker
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Decompiles a serialized Solana v0 transaction, resolves ALTs, enforces single-signer = taker,
 * discards safe prelude/postlude instructions (rebuilt by our own v0 compiler), and extracts the
 * single allowlisted swap instruction. Fails closed on any unknown instruction or foreign signer.
 */
export async function extractAtomicV0Swap(
  bytes: Uint8Array,
  accounts: TakerAccounts,
  rpc: Pick<Rpc, "getMultipleAccounts">,
  allowedPrograms: ReadonlySet<Address> = ATOMIC_SWAP_PROGRAMS,
): Promise<V0ExtractResult> {
  if (bytes.length === 0 || bytes.length > MAX_V0_TX_BYTES) return bad("transaction_encoding");
  const decoded = decodeTx(bytes);
  if (decoded === null) return bad("transaction_decode");
  if (decoded.message.version !== 0) return bad("message_version");
  if (
    decoded.sigCount !== 1 ||
    decoded.message.header.numSignerAccounts !== 1 ||
    decoded.message.header.numReadonlySignerAccounts !== 0 ||
    decoded.message.staticAccounts[0] !== accounts.taker
  ) {
    return bad("foreign_signer");
  }
  const resolved = await resolveKeys(decoded.message, rpc);
  if (!("keys" in resolved)) return resolved;
  const { keys, tables } = resolved;

  let swap: Ix | null = null;
  for (const compiled of decoded.message.instructions) {
    const program = keys[compiled.programAddressIndex]?.address;
    if (program === undefined) return bad("program_index");
    const metas: ResolvedKey[] = [];
    for (const index of compiled.accountIndices ?? []) {
      const key = keys[index];
      if (key === undefined) return bad("account_index");
      metas.push(key);
    }
    const ix: Ix = {
      programAddress: program,
      accounts: metas,
      data: new Uint8Array(compiled.data ?? []),
    };
    if (!onlyTakerSigns(ix, accounts.taker)) return bad("foreign_signer");
    if (allowedPrograms.has(program)) {
      if (swap !== null) return bad("second_swap");
      swap = ix;
    } else if (!isDiscardablePrelude(ix, accounts)) {
      return bad("unexpected_instruction");
    }
  }
  if (swap === null) return bad("missing_swap");
  const takerSigns = swap.accounts.some(
    (a) => a.address === accounts.taker && a.role.endsWith("s"),
  );
  if (!takerSigns) return bad("foreign_signer");
  return { ok: true, extracted: { swap, lookupTables: tables } };
}
