/**
 * Sunrise Solana swap constants, SwapProgramRule allowlist (reusing verified Jupiter, Titan,
 * and DFlow rules), and fail-closed v0 transaction extraction (sunrise/NOTES.md, 2026-12-11).
 */
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import type { QuoteRequest } from "@upb/core/model/offer";
import { ATA_PROGRAM, COMPUTE_BUDGET_PROGRAM } from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import type { AccountRole, Ix, Rpc, SwapProgramRule } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { DFLOW_PROGRAM, DFLOW_SWAP, DFLOW_SWAP2, SWAP_DATA, SWAP2_DATA } from "../dflow/program";
import { DFLOW_RULES } from "../dflow/rules";
import type { ProviderFailure } from "../http-source";
import { decodeBase64, onlyTakerSigns, readU16, readU64, startsWith } from "../instruction";
import { JUPITER_PROGRAM, ROUTE_V2, ROUTE_V2_DATA } from "../jupiter/program";
import { JUPITER_RULES } from "../jupiter/rules";
import type { PaceLimits } from "../pace";
import { MAX_LOOKUP_TABLES } from "../route";
import {
  SWAP_ROUTE_V3,
  SWAP_ROUTE_V3_ACCOUNTS,
  SWAP_ROUTE_V3_DATA,
  SWAP_ROUTE_V3_SPL_FLAGS,
  TITAN_PROGRAM,
} from "../titan/program";
import { TITAN_RULES } from "../titan/rules";

export const SUNRISE_BASE_URL = "https://api.sunrise.xyz";
export const SUNRISE_NATIVE_SOL = "native";
export const SUNRISE_MAX_TTL_MS = 30_000;
export const SUNRISE_MAX_QUOTES = 16;

/** Conservative 1 req/s ceiling with 10 s default back-off on 429. */
export const SUNRISE_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };

export interface SunriseRouteInfo {
  name: string;
  program: Address;
}

/** Atomic routes reviewed for single-transaction execution (`rfq-fill` excluded on purpose). */
export const SUNRISE_ATOMIC_ROUTES: ReadonlyMap<string, SunriseRouteInfo> = new Map([
  ["jupiter", { name: "Jupiter", program: JUPITER_PROGRAM }],
  ["titan", { name: "Titan", program: TITAN_PROGRAM }],
  ["dflow", { name: "DFlow", program: DFLOW_PROGRAM }],
]);

/** Union of verified SwapProgramRules for Sunrise's three reviewed atomic routers. */
export const SUNRISE_RULES: readonly SwapProgramRule[] = Object.freeze([
  ...JUPITER_RULES,
  ...TITAN_RULES,
  ...DFLOW_RULES,
]);

const MAX_TRANSACTION_BYTES = 1_232;

interface ResolvedKey {
  address: Address;
  role: AccountRole;
}

type DecodedMessage = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
type V0Message = Extract<DecodedMessage, { version: 0 }>;

export interface ExtractedSunriseSwap {
  swap: Ix;
  lookupTables: Address[];
}

export type SunriseExtractResult =
  | { ok: true; extracted: ExtractedSunriseSwap }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): SunriseExtractResult => ({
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
): Promise<{ keys: ResolvedKey[]; tables: Address[] } | SunriseExtractResult> {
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

/** Discard only compute-budget and taker-owned ATA creates; fee transfers and delegates fail. */
function isDiscardable(ix: Ix, taker: Address): boolean {
  if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) return true;
  if (ix.programAddress === ATA_PROGRAM) {
    const createOk = ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] ?? 2) <= 1);
    return createOk && ix.accounts[0]?.address === taker && ix.accounts[2]?.address === taker;
  }
  return false;
}

function checkRouterSwap(swap: Ix, request: QuoteRequest): string | null {
  if (swap.programAddress === JUPITER_PROGRAM) {
    if (!startsWith(swap.data, ROUTE_V2) || swap.data.length < ROUTE_V2_DATA.minLength) {
      return "swap_discriminator";
    }
    if (readU64(swap.data, ROUTE_V2_DATA.inAmount) !== request.amount) return "swap_amount";
    if (readU16(swap.data, ROUTE_V2_DATA.platformFeeBps) !== 0) return "platform_fee";
    if (readU16(swap.data, ROUTE_V2_DATA.positiveSlippageBps) !== 0) return "platform_fee";
    return null;
  }
  if (swap.programAddress === TITAN_PROGRAM) {
    if (!startsWith(swap.data, SWAP_ROUTE_V3) || swap.data.length < SWAP_ROUTE_V3_DATA.minLength) {
      return "swap_discriminator";
    }
    if (swap.data[SWAP_ROUTE_V3_DATA.flags] !== SWAP_ROUTE_V3_SPL_FLAGS) return "swap_flags";
    if (readU64(swap.data, SWAP_ROUTE_V3_DATA.inAmount) !== request.amount) return "swap_amount";
    if (readU16(swap.data, SWAP_ROUTE_V3_DATA.clientFeeRate) !== 0) return "platform_fee";
    if (swap.accounts.length < SWAP_ROUTE_V3_ACCOUNTS.minLength) return "swap_accounts";
    if (
      swap.accounts[SWAP_ROUTE_V3_ACCOUNTS.feeAccount]?.address !== TITAN_PROGRAM ||
      swap.accounts[SWAP_ROUTE_V3_ACCOUNTS.positiveSlippageFeeReceiver]?.address !== TITAN_PROGRAM
    ) {
      return "platform_fee";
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
 * Decodes Sunrise's base64 v0 `unsignedTransaction`, isolates the single swap instruction on
 * the quoted router program, and rejects v1/legacy transactions, foreign signers, fee transfers,
 * delegates, or unknown instructions.
 */
export async function extractSunriseSwap(
  txBase64: string,
  routerProgram: Address,
  request: QuoteRequest,
  accounts: TakerAccounts,
  rpc: Pick<Rpc, "getMultipleAccounts">,
): Promise<SunriseExtractResult> {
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
    } else if (!isDiscardable(ix, accounts.taker)) {
      return bad("unexpected_instruction");
    }
  }
  if (swap === null) return bad("missing_swap");
  const routerErr = checkRouterSwap(swap, request);
  if (routerErr !== null) return bad(routerErr);
  const accErr = checkSwapAccounts(swap, accounts);
  if (accErr !== null) return bad(accErr);
  return { ok: true, extracted: { swap, lookupTables: tables } };
}
