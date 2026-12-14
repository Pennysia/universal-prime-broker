/**
 * checkPolicy: the whole static check of a message we built, in order: decode (every
 * instruction typed, unknown refused) → grammar → value rules → swap rules. It returns what
 * the build needs next: the writable accounts to simulate and the facts the checks list shows.
 */
import type { Address } from "@solana/kit";
import type { AccountInfo, Ix, SwapProgramRule } from "../../types";
import type { ResolvedTable } from "../compile";
import { type DecodedMessage, decodeMessage } from "./decode";
import { parseGrammar, type Shape } from "./grammar";
import { checkSwap, type SwapFacts } from "./swap";
import { checkValues, type PolicyContext, type ValueFacts } from "./values";

export interface PolicyInput extends PolicyContext {
  message: Uint8Array;
  tables: readonly ResolvedTable[];
  rules: readonly SwapProgramRule[];
  /** Pre-state of every writable account (null = does not exist), fetched by us. */
  preState: ReadonlyMap<Address, AccountInfo | null>;
}

export interface TxInfo {
  decoded: DecodedMessage;
  shape: Shape;
  values: ValueFacts;
  swap: SwapFacts;
  /** Every writable key, static then loaded: the accounts the simulation must return. */
  writable: Address[];
}

/** Writable accounts of a composed instruction list (to fetch pre-state before compiling). */
export function writableAccounts(instructions: readonly Ix[]): Address[] {
  const out = new Set<Address>();
  for (const ix of instructions) {
    for (const a of ix.accounts) if (a.role.startsWith("w")) out.add(a.address);
  }
  return [...out];
}

export function checkPolicy(input: PolicyInput): TxInfo {
  const mode = input.settlement?.kind === "escrow" ? "escrow" : "atomic";
  const decoded = decodeMessage(input.message, input.tables, input.rules);
  const shape = parseGrammar(decoded.instructions, mode);
  const values = checkValues(decoded, shape, input);
  const swap = checkSwap(shape.swap, input.rules, input.accounts, input.preState, input.settlement);
  const writable = decoded.keys.filter((k) => k.writable).map((k) => k.address);
  return { decoded, shape, values, swap, writable };
}
