/**
 * Swap rules (design 3.5, H10, H12): the one swap instruction must belong to a program an
 * enabled provider declared, and its data must start with one of that program's reviewed
 * discriminators. Among its writable accounts, the only ones the wallet owns may be the input,
 * the output and the wSOL account (owners read from the pre-state we fetched, never from the
 * provider); our guard memories may not appear at all. A writable account missing from the
 * pre-state is refused: its owner is unknown.
 */
import type { Address } from "@solana/kit";
import type { AccountInfo, EscrowSettlement, SwapProgramRule } from "../../types";
import type { OrderAccounts } from "../compose";
import { refuse } from "../refuse";
import { decodeTokenAccount } from "../token-account";
import type { Decoded } from "./decode";

export interface SwapFacts {
  program: Address;
  label: string;
  discriminator: { name: string; source: string };
}

function startsWith(data: Uint8Array, prefix: Uint8Array): boolean {
  return prefix.length > 0 && data.length >= prefix.length && prefix.every((b, i) => data[i] === b);
}

export function checkSwap(
  swap: Extract<Decoded, { kind: "swap" }>,
  rules: readonly SwapProgramRule[],
  accounts: OrderAccounts,
  preState: ReadonlyMap<Address, AccountInfo | null>,
  settlement?: EscrowSettlement | null,
): SwapFacts {
  const rule = rules.find((r) => r.program === swap.program);
  if (rule === undefined) throw refuse("policy_refused", "swap_program");
  const ruleMode = rule.settlement ?? "atomic";
  const wantMode = settlement?.kind === "escrow" ? "escrow" : "atomic";
  if (ruleMode !== wantMode) throw refuse("policy_refused", "settlement_mode");
  const discriminator = rule.discriminators.find((d) => startsWith(swap.data, d.bytes));
  if (discriminator === undefined) throw refuse("policy_refused", "swap_discriminator");
  if (settlement?.kind === "escrow") {
    // Escrow PDA may be a readonly authority (1inch Fusion) or writable state account; the
    // escrow's source token account holding the locked input must always be writable.
    const hasEscrow = swap.accounts.some((k) => k.address === settlement.escrowAccount);
    const hasAta = swap.accounts.some(
      (k) => k.writable && k.address === settlement.escrowSourceAta,
    );
    if (!hasEscrow || !hasAta) throw refuse("policy_refused", "escrow_account_missing");
  }
  const memories = new Set<Address>(accounts.memory.map((m) => m.address));
  const allowed = new Set<Address>([accounts.wallet, accounts.input, accounts.output]);
  if (accounts.wsol !== null) allowed.add(accounts.wsol);
  for (const key of swap.accounts) {
    if (memories.has(key.address)) throw refuse("policy_refused", "swap_touches_guard");
    if (!key.writable || allowed.has(key.address)) continue;
    if (!preState.has(key.address)) {
      throw refuse("policy_refused", "pre_state_missing", { account: key.address });
    }
    const token = decodeTokenAccount(preState.get(key.address) ?? null);
    if (token !== null && token.owner === accounts.wallet) {
      throw refuse("policy_refused", "extra_wallet_account", { account: key.address });
    }
  }
  return {
    program: rule.program,
    label: rule.label,
    discriminator: { name: discriminator.name, source: discriminator.source },
  };
}
