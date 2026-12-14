/**
 * Delora Solana routing constants, SwapProgramRule allowlist (reusing verified Jupiter, OKX,
 * and DFlow rules), and fail-closed v0 transaction extraction (delora/NOTES.md, 2026-12-11).
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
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
import type { AccountRole, Ix, Rpc, SwapProgramRule } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { DFLOW_PROGRAM, DFLOW_SWAP, DFLOW_SWAP2, SWAP_DATA, SWAP2_DATA } from "../dflow/program";
import { DFLOW_RULES } from "../dflow/rules";
import type { ProviderFailure } from "../http-source";
import { decodeBase64, onlyTakerSigns, readU16, readU64, startsWith } from "../instruction";
import { JUPITER_PROGRAM, ROUTE_V2, ROUTE_V2_DATA } from "../jupiter/program";
import { JUPITER_RULES } from "../jupiter/rules";
import { OKX_ALLOWED_SWAPS, OKX_ROUTER_PROGRAM, OKX_SWAP_DATA } from "../okx/program";
import { OKX_RULES } from "../okx/rules";
import type { PaceLimits } from "../pace";
import { MAX_LOOKUP_TABLES } from "../route";

export const DELORA_BASE_URL = "https://api.delora.build";
export const DELORA_SOLANA_CHAIN_ID = 1_000_000_001;

/** Keyed tier allows 200 req/min (~3 req/s); pace conservatively with 10 s default 429 back-off. */
export const DELORA_PACE: Readonly<PaceLimits> = { intervalMs: 350, backOffMs: 10_000 };

export interface DeloraRouterInfo {
  name: string;
  program: Address;
}

export const DELORA_ROUTERS: ReadonlyMap<string, DeloraRouterInfo> = new Map([
  ["JUPITER", { name: "Jupiter", program: JUPITER_PROGRAM }],
  ["OKX", { name: "OKX", program: OKX_ROUTER_PROGRAM }],
  ["DFLOW", { name: "DFlow", program: DFLOW_PROGRAM }],
]);

/** Union of the verified SwapProgramRules for Delora's three reviewed Solana routers. */
export const DELORA_RULES: readonly SwapProgramRule[] = Object.freeze([
  ...JUPITER_RULES,
  ...OKX_RULES,
  ...DFLOW_RULES,
]);

const MAX_TRANSACTION_BYTES = 1_232;

interface ResolvedKey {
  address: Address;
  role: AccountRole;
}

type DecodedMessage = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
type V0Message = Extract<DecodedMessage, { version: 0 }>;

export interface ExtractedDeloraSwap {
  swap: Ix;
  lookupTables: Address[];
}

export type DeloraExtractResult =
  | { ok: true; extracted: ExtractedDeloraSwap }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): DeloraExtractResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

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
): Promise<{ keys: ResolvedKey[]; tables: Address[] } | DeloraExtractResult> {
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

/** Discard only compute-budget, taker ATA creates, and taker-only WSOL wrap/unwrap; fee transfers and delegates fail. */
function isDiscardable(ix: Ix, accounts: TakerAccounts, request: QuoteRequest): boolean {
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
    const isTransfer =
      ix.data.length === 12 &&
      ix.data[0] === 2 &&
      ix.data[1] === 0 &&
      ix.data[2] === 0 &&
      ix.data[3] === 0;
    return (
      isTransfer &&
      request.sell === WSOL_MINT &&
      ix.accounts[0]?.address === accounts.taker &&
      ix.accounts[1]?.address === accounts.source
    );
  }
  if (ix.programAddress === TOKEN_PROGRAM || ix.programAddress === TOKEN_2022_PROGRAM) {
    const tag = ix.data[0];
    if (
      tag === 17 &&
      ix.data.length === 1 &&
      request.sell === WSOL_MINT &&
      ix.accounts[0]?.address === accounts.source
    ) {
      return true;
    }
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

function checkRouterFeesAndAmount(swap: Ix, request: QuoteRequest): string | null {
  if (swap.programAddress === JUPITER_PROGRAM) {
    if (!startsWith(swap.data, ROUTE_V2) || swap.data.length < ROUTE_V2_DATA.minLength) {
      return "swap_discriminator";
    }
    if (readU64(swap.data, ROUTE_V2_DATA.inAmount) !== request.amount) return "swap_amount";
    if (readU16(swap.data, ROUTE_V2_DATA.platformFeeBps) !== 0) return "platform_fee";
    if (readU16(swap.data, ROUTE_V2_DATA.positiveSlippageBps) !== 0) return "platform_fee";
    return null;
  }
  if (swap.programAddress === OKX_ROUTER_PROGRAM) {
    const spec = OKX_ALLOWED_SWAPS.find((s) => startsWith(swap.data, s.bytes));
    if (spec === undefined) return "swap_discriminator";
    if (swap.data.length < OKX_SWAP_DATA.minLength) return "swap_data_length";
    if (readU64(swap.data, OKX_SWAP_DATA.amountIn) !== request.amount) return "swap_amount";
    for (const idx of spec.feeAccountIndices) {
      if (swap.accounts[idx]?.address !== OKX_ROUTER_PROGRAM) return "platform_fee";
    }
    return null;
  }
  if (swap.programAddress === DFLOW_PROGRAM) {
    const isSwap = startsWith(swap.data, DFLOW_SWAP) && swap.data.length >= SWAP_DATA.minLength;
    const isSwap2 = startsWith(swap.data, DFLOW_SWAP2) && swap.data.length >= SWAP2_DATA.minLength;
    if (!isSwap && !isSwap2) return "swap_discriminator";
    const feeOffset = isSwap2 ? swap.data.length - 3 : swap.data.length - 2;
    if (readU16(swap.data, feeOffset) !== 0) return "platform_fee";
    if (isSwap2 && swap.data[swap.data.length - 1] !== 0) return "platform_fee";
    return null;
  }
  return "swap_program";
}

function checkSwapAccounts(swap: Ix, accounts: TakerAccounts): string | null {
  const takerSigns = swap.accounts.some(
    (a) => a.address === accounts.taker && a.role.endsWith("s"),
  );
  if (!takerSigns || !onlyTakerSigns(swap, accounts.taker)) return "foreign_signer";
  const hasSource = swap.accounts.some((a) => a.address === accounts.source && a.role === "w");
  if (!hasSource) return "swap_source";
  const hasDest = swap.accounts.some((a) => a.address === accounts.destination && a.role === "w");
  if (!hasDest) return "swap_destination";
  return null;
}

/**
 * Decodes Delora's base64 v0 transaction, isolates the single swap instruction on the quoted
 * router program, and rejects foreign signers, fee transfers, delegates, or unknown instructions.
 */
export async function extractDeloraSwap(
  txBase64: string,
  routerProgram: Address,
  request: QuoteRequest,
  accounts: TakerAccounts,
  rpc: Pick<Rpc, "getMultipleAccounts">,
): Promise<DeloraExtractResult> {
  const bytes = decodeBase64(txBase64, MAX_TRANSACTION_BYTES);
  if (bytes === null) return bad("transaction_encoding");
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
  const foreignAtas: Ix[] = [];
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
    if (program === routerProgram) {
      if (swap !== null) return bad("second_swap");
      swap = ix;
    } else if (
      program === ATA_PROGRAM &&
      ix.data.length === 1 &&
      ix.data[0] === 1 &&
      ix.accounts[0]?.address === accounts.taker &&
      ix.accounts[2]?.address !== accounts.taker
    ) {
      foreignAtas.push(ix);
    } else if (!isDiscardable(ix, accounts, request)) {
      return bad("unexpected_instruction");
    }
  }
  if (swap === null) return bad("missing_swap");
  if (foreignAtas.length > 0) {
    const swapAccts = new Set(swap.accounts.map((a) => a.address));
    if (foreignAtas.some((ix) => !ix.accounts[1] || !swapAccts.has(ix.accounts[1].address))) {
      return bad("unexpected_instruction");
    }
  }
  const feeErr = checkRouterFeesAndAmount(swap, request);
  if (feeErr !== null) return bad(feeErr);
  const accErr = checkSwapAccounts(swap, accounts);
  if (accErr !== null) return bad(accErr);
  return { ok: true, extracted: { swap, lookupTables: tables } };
}
