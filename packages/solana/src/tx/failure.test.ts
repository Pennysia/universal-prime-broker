import type { Address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { LIGHTHOUSE_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { InstructionError } from "../types";
import { classifyError, failingProgram, failureReason } from "./failure";

const ROUTER = addr(50);
/** Our token → token layout: 0-1 budget, 2 ATA, 3-4 writes, 5 swap, 6-7 asserts, 8-9 closes. */
const PROGRAMS: Address[] = [
  addr(0),
  addr(0),
  addr(9),
  LIGHTHOUSE_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  ROUTER,
  LIGHTHOUSE_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
];
const programAt = (i: number) => PROGRAMS[i] ?? null;
const ix = (instructionIndex: number, custom: number | null): InstructionError => ({
  instructionIndex,
  custom,
  raw: "{}",
});
const frozenLogs = [
  `Program ${ROUTER} invoke [1]`,
  `Program ${TOKEN_PROGRAM} invoke [2]`,
  `Program ${TOKEN_PROGRAM} failed: custom program error: 0x11`,
  `Program ${ROUTER} failed: custom program error: 0x11`,
];

describe("classifyError", () => {
  it.each([
    ["output assert failed", ix(6, 6001), [], "min_not_met"],
    ["input assert failed", ix(7, 6001), [], "min_not_met"],
    ["6001 from the router is not ours", ix(5, 6001), [], "chain_error"],
    ["Lighthouse, another error", ix(3, 6011), [], "chain_error"],
    ["SPL insufficient funds in the swap", ix(5, 1), [], "insufficient_funds"],
    ["System: not enough lamports for the tip", ix(10, 1), [], "insufficient_funds"],
    ["a frozen account in the swap's CPI", ix(5, 17), frozenLogs, "account_frozen"],
    ["custom 17 without a token-program log line", ix(5, 17), [], "chain_error"],
    ["router slippage error", ix(5, 6000), [], "chain_error"],
    ["a non-custom instruction error", ix(5, null), [], "chain_error"],
    ["an index outside the message", ix(40, 6001), [], "chain_error"],
    ["not an instruction error", { raw: '"AccountInUse"' }, [], "chain_error"],
  ] as const)("%s", (_name, err, logs, expected) => {
    expect(classifyError(err, programAt, logs)).toBe(expected);
  });
});

describe("failingProgram", () => {
  it("takes the innermost failing program from the logs", () => {
    expect(failingProgram(frozenLogs)).toEqual({ program: TOKEN_PROGRAM, code: 17 });
    expect(failingProgram(frozenLogs.slice(3))).toEqual({ program: ROUTER, code: 17 });
    expect(failingProgram([])).toBeNull();
    expect(failingProgram(["Program log: failed"])).toBeNull();
  });
});

describe("failureReason", () => {
  it("maps to the order's reasons", () => {
    expect(failureReason("min_not_met")).toBe("min_not_met");
    expect(failureReason("insufficient_funds")).toBe("insufficient_funds");
    expect(failureReason("account_frozen")).toBe("chain_error");
    expect(failureReason("chain_error")).toBe("chain_error");
  });
});
