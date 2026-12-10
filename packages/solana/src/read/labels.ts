/**
 * Venue labels and candidate pool accounts for a swap (design 5.3, 4.4). Routers found at top
 * level or in inner instructions label the venue; a program we do not know is shown by its
 * shortened id, never given a name. The account keys are kept so the reference can match the
 * pools the swap actually touched.
 */
import { type Address, address } from "@solana/kit";
import { flatten } from "../balance/known-ix";
import { walletTokenAccounts } from "../balance/transfers";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
  TIP_ACCOUNTS,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "../constants";
import type { ParsedTx } from "../types";

export interface ProgramLabel {
  label: string;
  kind: "router" | "venue";
  source: string;
}

const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/** Programs that move SOL, open accounts or guard: never the venue. */
export const PLUMBING: ReadonlySet<Address> = new Set([
  SYSTEM_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  ATA_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  MEMO,
]);

const RAYDIUM = "https://docs.raydium.io/raydium/protocol/developers/addresses";
const METEORA = "https://docs.meteora.ag";
const PUMP = "https://github.com/pump-fun/pump-public-docs";

const row = (id: string, label: string, kind: ProgramLabel["kind"], source: string) =>
  [address(id), { label, kind, source }] as const;

/** Each id was checked to be an executable program account on mainnet (2026-12-11). */
export const PROGRAM_LABELS: ReadonlyMap<Address, ProgramLabel> = new Map([
  row("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", "Jupiter", "router", "https://dev.jup.ag"),
  row(
    "RaptorD5ojtsqDDtJeRsunPLg6GvLYNnwKJWxYE4m87",
    "Raptor",
    "router",
    "https://docs.solanatracker.io/raptor",
  ),
  row("T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT", "Titan", "router", "https://titandex.io"),
  row("675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", "Raydium AMM", "venue", RAYDIUM),
  row("CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", "Raydium CLMM", "venue", RAYDIUM),
  row("CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", "Raydium CPMM", "venue", RAYDIUM),
  row("LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", "Raydium LaunchLab", "venue", RAYDIUM),
  row(
    "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
    "Orca Whirlpools",
    "venue",
    "https://dev.orca.so",
  ),
  row("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", "Meteora DLMM", "venue", METEORA),
  row("Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB", "Meteora DAMM v1", "venue", METEORA),
  row("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", "Meteora DAMM v2", "venue", METEORA),
  row("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", "Meteora DBC", "venue", METEORA),
  row("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", "Pump.fun", "venue", PUMP),
  row("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", "PumpSwap", "venue", PUMP),
  row(
    "5ocnV1qiCgaQR8Jb8xWnVbApfaygJ8tNoZfgPwsgx9kx",
    "Sanctum Infinity",
    "venue",
    "https://learn.sanctum.so",
  ),
  row(
    "MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms",
    "Manifest",
    "venue",
    "https://github.com/CKS-Systems/manifest",
  ),
  row(
    "SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ",
    "Saber",
    "venue",
    "https://github.com/saber-hq/stable-swap",
  ),
]);

/** "6Vo3…uTAB": how a program we have no name for is shown. */
export function shortId(id: string): string {
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}

export interface Venue {
  /** Every non-plumbing program the swap ran, in execution order. */
  programs: Address[];
  label: string;
}

/** The first known router in execution order, else the first known venue, else a short id. */
export function venueOf(tx: Pick<ParsedTx, "instructions" | "inner">): Venue {
  const programs: Address[] = [];
  for (const { ix } of flatten(tx.instructions, tx.inner)) {
    if (!PLUMBING.has(ix.programId) && !programs.includes(ix.programId))
      programs.push(ix.programId);
  }
  const known = (kind: ProgramLabel["kind"]) =>
    programs.map((p) => PROGRAM_LABELS.get(p)).find((l) => l?.kind === kind);
  const first = programs[0];
  const label =
    known("router")?.label ??
    known("venue")?.label ??
    (first === undefined ? "unknown" : shortId(first));
  return { programs, label };
}

/**
 * Account keys that may be the pools the swap touched: everything but the signers, the
 * wallet's own token accounts, programs, sysvars and tip accounts. Kept in key order.
 */
export function candidateAccounts(tx: ParsedTx, wallet: Address): Address[] {
  const own = walletTokenAccounts(tx.balances, wallet, tx.instructions, tx.inner);
  const programs = new Set(venueOf(tx).programs);
  return tx.balances.accountKeys.filter(
    (key, i) =>
      tx.balances.accountKeys.indexOf(key) === i &&
      !tx.signers.includes(key) &&
      !own.has(key) &&
      !programs.has(key) &&
      !PLUMBING.has(key) &&
      !TIP_ACCOUNTS.has(key) &&
      !key.startsWith("Sysvar"),
  );
}
