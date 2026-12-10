/**
 * Raptor `POST /swap-instructions` → one swap instruction (design 3.5). The compute-budget
 * instructions (its limit, price and RequestHeapFrame), setup and cleanup are discarded: the
 * composer writes its own. Raptor takes no destination parameter, so the swap must already
 * spend from the taker's input ATA and deliver to the taker's output ATA (the wSOL ATA for SOL,
 * since we ask with `wrapUnwrapSol: false`). A JIT swap (`topLevelOnly`), a token-ledger or
 * tip instruction, a fee wallet, a platform fee or an in-swap unwrap is refused. When Raptor
 * re-plans it returns `quoteResponse`; that quote is checked like any other and its amounts
 * are the ones used, and the swap's own `min_return` must equal its minimum.
 */
import type { Address } from "@solana/kit";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { asAddress, asRecord, onlyTakerSigns, parseIx, sameKey } from "../instruction";
import { MAX_LOOKUP_TABLES } from "../route";
import { RAPTOR_PROGRAM, SWAP_ACCOUNTS } from "./program";
import { parseRaptorQuote, type RaptorQuote } from "./quote";
import { decodeRaptorSwap } from "./swap-data";

export interface RaptorInstructions {
  swap: Ix;
  lookupTables: Address[];
  quotedOut: Raw;
  providerMin: Raw;
}

export type RaptorInstructionsParse =
  | { ok: true; parts: RaptorInstructions }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): RaptorInstructionsParse => ({
  ok: false,
  status: "invalid_response",
  reason,
});
const present = (value: unknown) => value !== undefined && value !== null;

/** The /swap-instructions body for a kept quote. */
export function raptorInstructionsBody(taker: Address, quoteResponse: unknown) {
  return {
    userPublicKey: taker,
    quoteResponse,
    jitRouting: "false",
    // We wrap and unwrap SOL ourselves; an in-swap unwrap would close the account we guard.
    wrapUnwrapSol: false,
    txVersion: "V0",
  };
}

function checkSwap(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
  min: Raw,
): string | null {
  if (swap.programAddress !== RAPTOR_PROGRAM) return "swap_program";
  const data = decodeRaptorSwap(swap.data);
  if (data === null) return "swap_instruction";
  const at = (i: number) => swap.accounts[i];
  const payer = at(SWAP_ACCOUNTS.payer);
  if (payer?.address !== accounts.taker || !payer.role.endsWith("s")) return "swap_signer";
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  const source = at(SWAP_ACCOUNTS.sourceTokenAccount);
  if (source?.address !== accounts.source || source.role !== "w") return "swap_source";
  const destination = at(SWAP_ACCOUNTS.destinationTokenAccount);
  if (destination?.address !== accounts.destination || destination.role !== "w") {
    return "swap_destination";
  }
  if (!sameKey(at(SWAP_ACCOUNTS.sourceMint)?.address, request.sell)) return "swap_mints";
  if (!sameKey(at(SWAP_ACCOUNTS.destinationMint)?.address, request.buy)) return "swap_mints";
  if (at(SWAP_ACCOUNTS.feeWallet)?.address !== RAPTOR_PROGRAM) return "fee_wallet";
  if (data.feeBps !== 0 || data.chargeBps !== 0) return "platform_fee";
  if (data.unwrapSol) return "unwrap_sol";
  if (data.amountIn !== request.amount) return "swap_amount";
  if (data.minReturn !== min) return "swap_min";
  return null;
}

function parseTables(value: unknown): Address[] | null {
  if (!present(value)) return [];
  if (!Array.isArray(value) || value.length > MAX_LOOKUP_TABLES) return null;
  const out: Address[] = [];
  for (const item of value) {
    const table = asAddress(item);
    if (table === null) return null;
    out.push(table);
  }
  return out;
}

export function parseRaptorInstructions(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
  kept: RaptorQuote,
): RaptorInstructionsParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  if (body["topLevelOnly"] === true) return bad("top_level_only");
  if (present(body["tokenLedgerInstruction"])) return bad("token_ledger");
  if (present(body["tipInstruction"])) return bad("tip");
  let quote = kept;
  if (present(body["quoteResponse"])) {
    const replanned = parseRaptorQuote(body["quoteResponse"], request);
    if (!replanned.ok) return replanned;
    quote = replanned.quote;
  }
  const swap = parseIx(body["swapInstruction"]);
  if (swap === null) return bad("swap_instruction");
  const refused = checkSwap(swap, request, accounts, quote.providerMin);
  if (refused !== null) return bad(refused);
  const lookupTables = parseTables(body["addressLookupTableAddresses"]);
  if (lookupTables === null) return bad("lookup_tables");
  return {
    ok: true,
    parts: { swap, lookupTables, quotedOut: quote.out, providerMin: quote.providerMin },
  };
}
