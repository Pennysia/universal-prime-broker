/**
 * Classifies why a transaction failed on chain or in simulation (design 3.5 settler):
 * - Lighthouse AssertionFailed (custom 6001) at a Lighthouse instruction: the guard stopped a
 *   fill below the minimum → `min_not_met`;
 * - custom 1 (SPL Token InsufficientFunds; System ResultWithNegativeLamports) → `insufficient_funds`;
 * - custom 17 raised by a token program, as the logs name it (spike F11) → `account_frozen`;
 * - anything else, or an error we cannot read → `chain_error`.
 * The order's FailureReason has no frozen case yet, so `failureReason` reports it as chain_error.
 */
import type { Address } from "@solana/kit";
import type { FailureReason } from "@upb/core/model/order";
import { LIGHTHOUSE_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { InstructionError } from "../types";

export const LIGHTHOUSE_ASSERTION_FAILED = 6001;
const INSUFFICIENT_FUNDS = 1;
const ACCOUNT_FROZEN = 17;

export type FailureKind = "min_not_met" | "insufficient_funds" | "account_frozen" | "chain_error";

const FAILED_LINE =
  /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) failed: custom program error: 0x([0-9a-f]+)$/;

/**
 * The program and custom code of the first "Program … failed: custom program error" log line:
 * the innermost failure (each caller then fails with the same error).
 */
export function failingProgram(logs: readonly string[]): { program: string; code: number } | null {
  for (const line of logs) {
    const match = FAILED_LINE.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      return { program: match[1], code: Number.parseInt(match[2], 16) };
    }
  }
  return null;
}

/**
 * @param err the node's error for the transaction
 * @param programAt the program of a top-level instruction by index (from our stored message)
 * @param logs the transaction's logs, when available (simulation, getTransaction)
 */
export function classifyError(
  err: InstructionError | { raw: string },
  programAt: (index: number) => Address | null,
  logs: readonly string[] = [],
): FailureKind {
  if (!("instructionIndex" in err)) return "chain_error";
  const { custom, instructionIndex } = err;
  if (
    custom === LIGHTHOUSE_ASSERTION_FAILED &&
    programAt(instructionIndex) === LIGHTHOUSE_PROGRAM
  ) {
    return "min_not_met";
  }
  if (custom === INSUFFICIENT_FUNDS) return "insufficient_funds";
  const failing = failingProgram(logs);
  const tokenProgram =
    failing?.program === TOKEN_PROGRAM || failing?.program === TOKEN_2022_PROGRAM;
  if (custom === ACCOUNT_FROZEN && tokenProgram && failing?.code === ACCOUNT_FROZEN) {
    return "account_frozen";
  }
  return "chain_error";
}

/** The order's failure reason for a classified on-chain failure. */
export function failureReason(
  kind: FailureKind,
): Extract<FailureReason, "min_not_met" | "insufficient_funds" | "chain_error"> {
  return kind === "account_frozen" ? "chain_error" : kind;
}
