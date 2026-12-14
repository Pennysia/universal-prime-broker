/**
 * The sequence grammar (design 3.5): the decoded top-level instructions must read
 *
 *   budget{2} setup* guardWrite{2} swap guardAssert{2} guardClose{2} tidy* tip?
 *
 * with budget = limit then price, setup = ATA create, SOL transfer or SyncNative, tidy =
 * CloseAccount and tip = one SOL transfer. Exactly one swap; nothing between the swap and its
 * asserts; no transfer after the asserts except the final tip. What each slot may contain is
 * the value rules' job; here only the order is checked.
 */
import { refuse } from "../refuse";
import type { Decoded } from "./decode";

type Of<K extends Decoded["kind"]> = Extract<Decoded, { kind: K }>;
export type SetupIx = Of<"ata_create"> | Of<"sol_transfer"> | Of<"sync_native">;

export interface Shape {
  limit: Of<"budget_limit">;
  price: Of<"budget_price">;
  setup: SetupIx[];
  writes: [Of<"guard_write">] | [Of<"guard_write">, Of<"guard_write">];
  swap: Of<"swap">;
  asserts: [Of<"guard_assert">] | [Of<"guard_assert">, Of<"guard_assert">];
  closes: [Of<"guard_close">] | [Of<"guard_close">, Of<"guard_close">];
  tidy: Of<"close_account">[];
  tip: Of<"sol_transfer"> | null;
}

const SETUP = new Set<Decoded["kind"]>(["ata_create", "sol_transfer", "sync_native"]);

export function parseGrammar(
  instructions: readonly Decoded[],
  mode: "atomic" | "escrow" = "atomic",
): Shape {
  let at = 0;
  const peek = () => instructions[at];
  const take = <K extends Decoded["kind"]>(kind: K): Of<K> => {
    const next = instructions[at];
    if (next?.kind !== kind) {
      throw refuse("policy_refused", "grammar", {
        position: at,
        expected: kind,
        found: next?.kind ?? "end",
      });
    }
    at += 1;
    return next as Of<K>;
  };
  const limit = take("budget_limit");
  const price = take("budget_price");
  const setup: SetupIx[] = [];
  for (let next = peek(); next !== undefined && SETUP.has(next.kind); next = peek()) {
    setup.push(next as SetupIx);
    at += 1;
  }
  const writes: Shape["writes"] =
    mode === "escrow" ? [take("guard_write")] : [take("guard_write"), take("guard_write")];
  const swap = take("swap");
  const asserts: Shape["asserts"] =
    mode === "escrow" ? [take("guard_assert")] : [take("guard_assert"), take("guard_assert")];
  const closes: Shape["closes"] =
    mode === "escrow" ? [take("guard_close")] : [take("guard_close"), take("guard_close")];
  const tidy: Shape["tidy"] = [];
  while (peek()?.kind === "close_account") tidy.push(take("close_account"));
  const tip = peek()?.kind === "sol_transfer" ? take("sol_transfer") : null;
  if (at !== instructions.length) {
    throw refuse("policy_refused", "grammar", {
      position: at,
      expected: "end",
      found: peek()?.kind ?? "end",
    });
  }
  return { limit, price, setup, writes, swap, asserts, closes, tidy, tip };
}
