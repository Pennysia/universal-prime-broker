/**
 * The checks a build ticket lists (design 3.5): one line per check that passed, in a fixed
 * order, from the policy and effects results. A failed check never reaches here: it is an
 * error, never a ticket. The text carries no numbers: every amount travels structured, raw
 * units of its mint (SOL as the SOL mint, in lamports), and the web shows it with the token's
 * decimals and symbol.
 */
import type { Mint, Raw } from "@upb/core/model/amount";
import type { Check, CheckAmount } from "@upb/core/model/order";
import { WSOL_MINT } from "../constants";
import type { EscrowSettlement } from "../types";
import type { OrderAccounts } from "./compose";
import type { Effects } from "./effects";
import type { TxInfo } from "./policy/check";

export interface ChecksInput {
  info: TxInfo;
  effects: Effects;
  accounts: OrderAccounts;
  amount: bigint;
  floor: bigint;
  settlement?: EscrowSettlement | null;
}

function of(label: string, mint: Mint, raw: bigint): CheckAmount {
  if (raw < 0n) throw new RangeError(`check amount ${label} is negative`);
  return { label, amount: { mint, raw: raw as Raw } };
}

export function buildChecks(input: ChecksInput): Check[] {
  const { info, effects, accounts, amount, floor } = input;
  const count = info.decoded.instructions.length;
  const buy = accounts.buy.mint;
  const sell = accounts.sell.mint;
  const buyingSol = buy === WSOL_MINT;
  const line = (id: Check["id"], detail: string, amounts: CheckAmount[] = []): Check => ({
    id,
    ok: true,
    detail,
    amounts,
  });
  const escrow = input.settlement?.kind === "escrow";
  const received = effects.solSpent < 0n;
  return [
    line("built_by_us", "Composed and compiled by the server; only these bytes are accepted"),
    line("grammar", `${count} instructions in the allowed order, one swap`),
    line("swap_allowed", `${info.swap.label}: ${info.swap.discriminator.name}`),
    line(
      "output_guard",
      escrow
        ? "On-chain escrow enforces minimum output"
        : "Lighthouse: output must rise by at least",
      [of("At least", buy, floor)],
    ),
    line("input_guard", "Lighthouse: input may fall by at most", [of("At most", sell, amount)]),
    line(
      "simulated_delivery",
      escrow
        ? "Simulated escrow deposit; auction settles on-chain"
        : "Simulated delivery of these bytes",
      [
        of(
          escrow ? "Escrowed" : "Delivered",
          escrow ? sell : buy,
          escrow ? amount : effects.delivered,
        ),
        of("Minimum", buy, floor),
      ],
    ),
    line(
      "delivery_in_guard",
      escrow
        ? "Escrow PDA verified; fill delivers directly to wallet"
        : buyingSol
          ? "Delivered through the guarded wSOL account"
          : "Delivered exactly into the guarded account",
    ),
    line("no_approvals", "No delegate, owner or close-authority change"),
    line("other_accounts_unchanged", "No other wallet token account decreased"),
    received
      ? line("sol_spend", "Net SOL received, after fee and tip", [
          of("Received", WSOL_MINT, -effects.solSpent),
          of("Fee and tip at most", WSOL_MINT, effects.solBound),
        ])
      : line("sol_spend", "SOL spent within its bound", [
          of("Spent", WSOL_MINT, effects.solSpent),
          of("At most", WSOL_MINT, effects.solBound),
        ]),
  ];
}
