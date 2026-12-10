/**
 * The checks a build ticket lists (design 3.5): one line per check that passed, in a fixed
 * order, from the policy and effects results. A failed check never reaches here: it is an
 * error, never a ticket. Amounts are raw units of their mint (lamports for SOL); the web
 * formats them.
 */
import type { Check } from "@upb/core/model/order";
import { WSOL_MINT } from "../constants";
import type { OrderAccounts } from "./compose";
import type { Effects } from "./effects";
import type { TxInfo } from "./policy/check";

export interface ChecksInput {
  info: TxInfo;
  effects: Effects;
  accounts: OrderAccounts;
  amount: bigint;
  floor: bigint;
}

export function buildChecks(input: ChecksInput): Check[] {
  const { info, effects, accounts, amount, floor } = input;
  const count = info.decoded.instructions.length;
  const buyingSol = accounts.buy.mint === WSOL_MINT;
  const line = (id: Check["id"], detail: string): Check => ({ id, ok: true, detail });
  return [
    line("built_by_us", "Composed and compiled by the server; only these bytes are accepted"),
    line("grammar", `${count} instructions in the allowed order, one swap`),
    line("swap_allowed", `${info.swap.label}: ${info.swap.discriminator.name}`),
    line("output_guard", `Lighthouse: output must rise by at least ${floor}`),
    line("input_guard", `Lighthouse: input may fall by at most ${amount}`),
    line("simulated_delivery", `Simulated ${effects.delivered}, minimum ${floor}`),
    line(
      "delivery_in_guard",
      buyingSol
        ? "Delivered through the guarded wSOL account"
        : "Delivered exactly into the guarded account",
    ),
    line("no_approvals", "No delegate, owner or close-authority change"),
    line("other_accounts_unchanged", "No other wallet token account decreased"),
    line(
      "sol_spend",
      effects.solSpent < 0n
        ? `Net SOL received ${-effects.solSpent} lamports, after fee and tip of at most ${effects.solBound}`
        : `SOL spent ${effects.solSpent} of at most ${effects.solBound} lamports`,
    ),
  ];
}
