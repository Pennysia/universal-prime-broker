/**
 * Binance instruction list parsing and extraction (binance/NOTES.md).
 * Parses `{ programId, accounts: [{ pubkey, isSigner, isWritable }], data }` with Binance's
 * 256-meta cap, validates and discards compute-budget, ATA, wSOL wrap/unwrap, router
 * `BatchCreateTokenAccounts` (0x07) and router wSOL close (0x09) instructions, enforces that
 * only the taker ever signs, and returns the single `SwapWithPositiveSlippageV4` (0x11) ix.
 */
import type { Address } from "@solana/kit";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "@upb/solana/constants";
import type { AccountRole, Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { asAddress, asRecord, decodeBase64, onlyTakerSigns, startsWith } from "../instruction";
import {
  BATCH_CREATE_TOKEN_ACCOUNTS,
  BINANCE_ROUTER_PROGRAM,
  MAX_BINANCE_IX_ACCOUNTS,
  ROUTER_CLOSE_ACCOUNT,
  SWAP_WITH_POSITIVE_SLIPPAGE_V4,
} from "./program";

const MAX_INSTRUCTIONS = 64;

const role = (s: boolean, w: boolean): AccountRole => (s ? (w ? "ws" : "rs") : w ? "w" : "r");

/** Parses one `{ programId, accounts, data }` entry with Binance's 256-meta cap. */
export function parseBinanceIx(value: unknown): Ix | null {
  const ix = asRecord(value);
  if (ix === null) return null;
  const programAddress = asAddress(ix["programId"]);
  const data = decodeBase64(ix["data"]);
  const metas = ix["accounts"];
  if (programAddress === null || data === null || !Array.isArray(metas)) return null;
  if (metas.length > MAX_BINANCE_IX_ACCOUNTS) return null;
  const accounts: Ix["accounts"] = [];
  for (const item of metas) {
    const meta = asRecord(item);
    const pubkey = asAddress(meta?.["pubkey"]);
    const isSigner = meta?.["isSigner"];
    const isWritable = meta?.["isWritable"];
    if (pubkey === null || typeof isSigner !== "boolean" || typeof isWritable !== "boolean") {
      return null;
    }
    accounts.push({ address: pubkey, role: role(isSigner, isWritable) });
  }
  return { programAddress, accounts, data };
}

function isDiscardableBudget(ix: Ix): boolean {
  return (ix.data[0] === 2 && ix.data.length === 5) || (ix.data[0] === 3 && ix.data.length === 9);
}

function isDiscardableAta(ix: Ix, taker: Address): boolean {
  const tagOk =
    ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] === 0 || ix.data[0] === 1));
  return tagOk && ix.accounts[0]?.address === taker;
}

function isDiscardableSystem(ix: Ix, request: QuoteRequest, accounts: TakerAccounts): boolean {
  if (request.sell !== WSOL_MINT || ix.data.length !== 12 || ix.accounts.length !== 2) return false;
  const tag = new DataView(ix.data.buffer, ix.data.byteOffset, 4).getUint32(0, true);
  return (
    tag === 2 &&
    ix.accounts[0]?.address === accounts.taker &&
    ix.accounts[1]?.address === accounts.source
  );
}

function wsolAtaOf(request: QuoteRequest, accounts: TakerAccounts): Address | null {
  if (request.sell === WSOL_MINT) return accounts.source;
  if (request.buy === WSOL_MINT) return accounts.destination;
  return null;
}

function isDiscardableToken(ix: Ix, request: QuoteRequest, accounts: TakerAccounts): boolean {
  if (ix.data.length !== 1) return false;
  if (ix.data[0] === 17) {
    return (
      request.sell === WSOL_MINT &&
      ix.accounts.length === 1 &&
      ix.accounts[0]?.address === accounts.source
    );
  }
  const wsolAta = wsolAtaOf(request, accounts);
  return (
    ix.data[0] === 9 &&
    wsolAta !== null &&
    ix.accounts.length === 3 &&
    ix.accounts[0]?.address === wsolAta &&
    ix.accounts[1]?.address === accounts.taker &&
    ix.accounts[2]?.address === accounts.taker
  );
}

function isValidBatchCreate(ix: Ix, taker: Address): boolean {
  if (ix.data.length !== 1 || ix.accounts.length < 7 || (ix.accounts.length - 3) % 4 !== 0) {
    return false;
  }
  if (
    ix.accounts[0]?.address !== taker ||
    ix.accounts[1]?.address !== SYSTEM_PROGRAM ||
    ix.accounts[2]?.address !== ATA_PROGRAM
  ) {
    return false;
  }
  for (let i = 3; i < ix.accounts.length; i += 4) {
    const prog = ix.accounts[i]?.address;
    if (prog !== TOKEN_PROGRAM && prog !== TOKEN_2022_PROGRAM) return false;
  }
  return true;
}

function isValidRouterClose(ix: Ix, request: QuoteRequest, accounts: TakerAccounts): boolean {
  const wsolAta = wsolAtaOf(request, accounts);
  return (
    wsolAta !== null &&
    ix.data.length === 1 &&
    ix.accounts.length === 4 &&
    ix.accounts[0]?.address === accounts.taker &&
    ix.accounts[1]?.address === accounts.taker &&
    ix.accounts[2]?.address === TOKEN_PROGRAM &&
    ix.accounts[3]?.address === wsolAta
  );
}

/** Extracts the single `SwapWithPositiveSlippageV4` instruction; refuses sponsors and extras. */
export function extractBinanceSwap(
  list: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
): { ok: true; swap: Ix } | { ok: false; reason: string } {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_INSTRUCTIONS) {
    return { ok: false, reason: "instruction_list" };
  }
  let swap: Ix | null = null;
  for (const item of list) {
    const ix = parseBinanceIx(item);
    if (ix === null) return { ok: false, reason: "malformed_instruction" };
    if (!onlyTakerSigns(ix, accounts.taker)) return { ok: false, reason: "extra_signer" };
    if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) {
      if (!isDiscardableBudget(ix)) return { ok: false, reason: "compute_budget" };
      continue;
    }
    if (ix.programAddress === ATA_PROGRAM) {
      if (!isDiscardableAta(ix, accounts.taker)) return { ok: false, reason: "ata_instruction" };
      continue;
    }
    if (ix.programAddress === SYSTEM_PROGRAM) {
      if (!isDiscardableSystem(ix, request, accounts)) {
        return { ok: false, reason: "unexpected_system_instruction" };
      }
      continue;
    }
    if (ix.programAddress === TOKEN_PROGRAM) {
      if (!isDiscardableToken(ix, request, accounts)) {
        return { ok: false, reason: "unexpected_token_instruction" };
      }
      continue;
    }
    if (ix.programAddress !== BINANCE_ROUTER_PROGRAM) {
      return { ok: false, reason: "unexpected_program" };
    }
    if (startsWith(ix.data, BATCH_CREATE_TOKEN_ACCOUNTS)) {
      if (!isValidBatchCreate(ix, accounts.taker)) {
        return { ok: false, reason: "malformed_batch_create" };
      }
      continue;
    }
    if (startsWith(ix.data, ROUTER_CLOSE_ACCOUNT)) {
      if (!isValidRouterClose(ix, request, accounts)) {
        return { ok: false, reason: "malformed_router_close" };
      }
      continue;
    }
    if (!startsWith(ix.data, SWAP_WITH_POSITIVE_SLIPPAGE_V4)) {
      return { ok: false, reason: "disallowed_discriminator" };
    }
    if (swap !== null) return { ok: false, reason: "multiple_swaps" };
    swap = ix;
  }
  return swap === null ? { ok: false, reason: "missing_swap" } : { ok: true, swap };
}
