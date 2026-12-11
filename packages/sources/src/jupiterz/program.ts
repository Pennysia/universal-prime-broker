/**
 * JupiterZ Order Engine program constants, SwapProgramRule allowlist, and fail-closed v0
 * transaction extraction (jupiterz/NOTES.md, verified 2026-12-11).
 */
import {
  type Address,
  address,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { ATA_PROGRAM, COMPUTE_BUDGET_PROGRAM, SYSTEM_PROGRAM } from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import type { AccountRole, Ix, Rpc, SwapProgramRule } from "@upb/solana/types";
import { type TakerAccounts, tokenProgramOf } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { decodeBase64, hexBytes, onlyTakerSigns, readU64, startsWith } from "../instruction";
import type { PaceLimits } from "../pace";
import { MAX_LOOKUP_TABLES } from "../route";

export const JUPITERZ_BASE_URL = "https://api.jup.ag/swap/v2/jupiterz";

/** Jupiter Order Engine (jup-ag/rfq-webhook-toolkit, MIT; Offside Labs audit Nov 2024). */
export const JUPITERZ_PROGRAM: Address = address("61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH");

/** sha256("global:fill")[0..8] from the Order Engine Anchor IDL. */
export const JUPITERZ_FILL = hexBytes("a860b7a35c0a28a0");

export const JUPITERZ_IDL_SOURCE =
  "Jupiter Order Engine Anchor IDL (https://github.com/jup-ag/rfq-webhook-toolkit) for 61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH (fill = sha256('global:fill')[0..8]), verified 2026-12-11";

export const JUPITERZ_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: JUPITERZ_PROGRAM,
    label: "JupiterZ",
    discriminators: [{ bytes: JUPITERZ_FILL, name: "fill", source: JUPITERZ_IDL_SOURCE }],
  },
]);

/** Keyed tier ceiling: 1 req/s, 10 s default back-off on 429. */
export const JUPITERZ_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };
export const JUPITERZ_MAX_LIFETIME_SEC = 120;
export const JUPITERZ_MIN_VALIDITY_SEC = 15;

export const FILL_ACCOUNTS = {
  taker: 0,
  maker: 1,
  takerInputTokenAccount: 2,
  takerOutputTokenAccount: 4,
  inputMint: 6,
  inputTokenProgram: 7,
  outputMint: 8,
  outputTokenProgram: 9,
  systemProgram: 10,
  minLength: 11,
  maxLength: 12,
} as const;

export const FILL_DATA = {
  inputAmount: 8,
  outputAmount: 16,
  expireAt: 24,
  minLength: 32,
  maxLength: 64,
} as const;

const MAX_TRANSACTION_BYTES = 1_232;

export interface ExtractedFill {
  swap: Ix;
  lookupTables: Address[];
  inputAmount: Raw;
  outputAmount: Raw;
  expireAtSec: number;
}

export type FillExtractResult =
  | { ok: true; extracted: ExtractedFill }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): FillExtractResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

interface ResolvedKey {
  address: Address;
  role: AccountRole;
}

type DecodedMessage = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
type V0Message = Extract<DecodedMessage, { version: 0 }>;

function decodeTx(bytes: Uint8Array): { message: DecodedMessage; sigCount: number } | null {
  try {
    const tx = getTransactionDecoder().decode(bytes);
    const sigCount = Object.keys(tx.signatures).length;
    return { message: getCompiledTransactionMessageDecoder().decode(tx.messageBytes), sigCount };
  } catch {
    return null;
  }
}

async function resolveKeys(
  message: V0Message,
  rpc: Pick<Rpc, "getMultipleAccounts">,
): Promise<{ keys: ResolvedKey[]; tables: Address[] } | FillExtractResult> {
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
    for (const index of lookup.writableIndexes) {
      const addr = table.addresses[index];
      if (addr === undefined) return bad("lookup_index");
      writable.push({ address: addr, role: "w" });
    }
    for (const index of lookup.readonlyIndexes) {
      const addr = table.addresses[index];
      if (addr === undefined) return bad("lookup_index");
      readonly.push({ address: addr, role: "r" });
    }
  }
  return { keys: [...keys, ...writable, ...readonly], tables };
}

/** Only compute-budget and taker-owned ATA creates may be discarded; fee transfers/delegates fail. */
function isDiscardable(ix: Ix, taker: Address): boolean {
  if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) return true;
  if (ix.programAddress !== ATA_PROGRAM) return false;
  const createOk = ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] ?? 2) <= 1);
  return createOk && ix.accounts[0]?.address === taker && ix.accounts[2]?.address === taker;
}

export interface FillExpectation {
  request: QuoteRequest;
  accounts: TakerAccounts;
  expectedOut: Raw;
  nowSec: number;
}

function validateFillIx(
  swap: Ix,
  expect: FillExpectation,
):
  | { ok: true; inputAmount: Raw; outputAmount: Raw; expireAtSec: number }
  | { ok: false; reason: string } {
  const { data } = swap;
  if (!startsWith(data, JUPITERZ_FILL)) return { ok: false, reason: "swap_discriminator" };
  if (data.length < FILL_DATA.minLength || data.length > FILL_DATA.maxLength) {
    return { ok: false, reason: "swap_data_length" };
  }
  const n = swap.accounts.length;
  if (n < FILL_ACCOUNTS.minLength || n > FILL_ACCOUNTS.maxLength) {
    return { ok: false, reason: "swap_accounts_length" };
  }
  const at = (i: number) => swap.accounts[i];
  const sellProg = tokenProgramOf(expect.request.sell);
  const buyProg = tokenProgramOf(expect.request.buy);
  if (sellProg === null || buyProg === null) return { ok: false, reason: "unreviewed_mint" };
  const A = FILL_ACCOUNTS;
  if (at(A.taker)?.address !== expect.accounts.taker || at(A.taker)?.role !== "ws") {
    return { ok: false, reason: "swap_taker" };
  }
  if (!onlyTakerSigns(swap, expect.accounts.taker)) return { ok: false, reason: "foreign_signer" };
  if (at(A.maker)?.address === expect.accounts.taker) return { ok: false, reason: "swap_maker" };
  if (
    at(A.takerInputTokenAccount)?.address !== expect.accounts.source ||
    at(A.takerInputTokenAccount)?.role !== "w"
  ) {
    return { ok: false, reason: "swap_source" };
  }
  if (
    at(A.takerOutputTokenAccount)?.address !== expect.accounts.destination ||
    at(A.takerOutputTokenAccount)?.role !== "w"
  ) {
    return { ok: false, reason: "swap_destination" };
  }
  if (
    at(A.inputMint)?.address !== (expect.request.sell as string) ||
    at(A.outputMint)?.address !== (expect.request.buy as string) ||
    at(A.inputTokenProgram)?.address !== sellProg ||
    at(A.outputTokenProgram)?.address !== buyProg ||
    at(A.systemProgram)?.address !== SYSTEM_PROGRAM
  ) {
    return { ok: false, reason: "swap_mints_or_programs" };
  }
  const inputAmount = readU64(data, FILL_DATA.inputAmount);
  const outputAmount = readU64(data, FILL_DATA.outputAmount);
  const expireRaw = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigInt64(
    FILL_DATA.expireAt,
    true,
  );
  if (inputAmount !== expect.request.amount) return { ok: false, reason: "swap_amount" };
  if (outputAmount === null || outputAmount < expect.expectedOut || outputAmount === 0n) {
    return { ok: false, reason: "swap_output" };
  }
  if (expireRaw <= BigInt(expect.nowSec + JUPITERZ_MIN_VALIDITY_SEC)) {
    return { ok: false, reason: "swap_expiring" };
  }
  if (expireRaw > BigInt(expect.nowSec + JUPITERZ_MAX_LIFETIME_SEC)) {
    return { ok: false, reason: "swap_lifetime" };
  }
  return {
    ok: true,
    inputAmount: inputAmount as Raw,
    outputAmount: outputAmount as Raw,
    expireAtSec: Number(expireRaw),
  };
}

/**
 * Decodes a base64 v0 transaction from JupiterZ, isolates the single `fill` instruction,
 * and rejects foreign signers/sponsors, fee transfers, delegates, or unknown instructions.
 */
export async function extractJupiterzFill(
  txBase64: string,
  expect: FillExpectation,
  rpc: Pick<Rpc, "getMultipleAccounts">,
): Promise<FillExtractResult> {
  const bytes = decodeBase64(txBase64, MAX_TRANSACTION_BYTES);
  if (bytes === null) return bad("transaction_encoding");
  const decoded = decodeTx(bytes);
  if (decoded === null) return bad("transaction_decode");
  if (decoded.message.version !== 0) return bad("message_version");
  if (
    decoded.sigCount !== 1 ||
    decoded.message.header.numSignerAccounts !== 1 ||
    decoded.message.header.numReadonlySignerAccounts !== 0 ||
    decoded.message.staticAccounts[0] !== expect.accounts.taker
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
    if (!onlyTakerSigns(ix, expect.accounts.taker)) return bad("foreign_signer");
    if (program === JUPITERZ_PROGRAM) {
      if (swap !== null) return bad("second_swap");
      swap = ix;
    } else if (!isDiscardable(ix, expect.accounts.taker)) {
      return bad("unexpected_instruction");
    }
  }
  if (swap === null) return bad("missing_swap");
  const checked = validateFillIx(swap, expect);
  if (!checked.ok) return bad(checked.reason);
  return {
    ok: true,
    extracted: {
      swap,
      lookupTables: tables,
      inputAmount: checked.inputAmount,
      outputAmount: checked.outputAmount,
      expireAtSec: checked.expireAtSec,
    },
  };
}
