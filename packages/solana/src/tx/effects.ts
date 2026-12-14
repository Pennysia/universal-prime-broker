/**
 * The effects check (design 3.5), all from the one normalised simulation. Delivery is measured
 * by the one delivery function (`deliveredBySwap`, with our composed instructions as evidence)
 * and refused when:
 * - it is below the reviewed floor, or the fee needed to measure SOL is missing;
 * - a token output's guarded account did not receive exactly what was delivered, or the swap
 *   opened a wallet-owned token account and left it open (delivery_outside_guard);
 * - the input account lost more than `amount`;
 * - any other wallet-owned token account decreased or was closed;
 * - any writable token account gained a delegate or a larger delegated amount, changed owner
 *   (token owner or program owner), or got a close authority other than the wallet;
 * - the wallet stopped being a plain System account (Allocate, Assign);
 * - the wallet's SOL (lamports plus wSOL) fell by more than the amount (when selling SOL) +
 *   the fee + the tip + the rent of the output account we open.
 * Lamports sent to the address of an account we create before it exists (a System account
 * with no data) count as absent; the rent we allow is then only the wallet's top-up.
 *
 * Limitation: when buying SOL the guarded wSOL account is closed by our own tidy, so its
 * post-swap amount is not in the final state; delivery is then the wallet's SOL change with
 * only what we composed added back (the fee, our tip, the rent of our own instructions) and
 * must still reach the floor. A tip or rent the wallet pays inside the swap is the swap's
 * cost, never added back: the on-chain guard watches only the wSOL account, so this is the
 * one check of the SOL the wallet keeps.
 */
import type { Address } from "@solana/kit";
import { type Lamports, type Raw, raw } from "@upb/core/model/amount";
import { deliveredBySwap, walletFee } from "../balance/delivered";
import { ownerDeltas } from "../balance/deltas";
import { ixToParsed } from "../balance/known-ix";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  LIGHTHOUSE_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../constants";
import type { EscrowSettlement, Ix } from "../types";
import type { OrderAccounts } from "./compose";
import { refuse } from "./refuse";
import type { AccountChange, NormalisedSim } from "./sim";

/** Maximum total rent (escrow PDA + escrow ATA) an async escrow create may lock (0.01 SOL). */
export const MAX_ESCROW_RENT_LAMPORTS = 10_000_000n;

export interface EffectsContext {
  accounts: OrderAccounts;
  amount: Raw;
  floor: Raw;
  /** The tip the value rules accepted, in lamports (0 when Sender is off). */
  tip: bigint;
  /** Rent-exempt minimum of the output token account, read from the chain. */
  outputRent: Lamports;
  /** Our composed instructions, in order: the evidence for fees, tips and rent. */
  instructions: readonly Ix[];
  /** Present only for async on-chain escrow intent swaps. */
  settlement?: EscrowSettlement | null;
}

export interface Effects {
  delivered: Raw;
  fee: Lamports;
  /** Token output only: the guarded account's change (equal to delivered); null for SOL. */
  outputDelta: bigint | null;
  /** The wallet's SOL (lamports + wSOL) decrease, and the most it may be. */
  solSpent: bigint;
  solBound: bigint;
}

/** Programs of the instructions we compose around the swap (never a swap program). */
const COMPOSED_PROGRAMS = new Set<Address>([
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  ATA_PROGRAM,
  LIGHTHOUSE_PROGRAM,
]);

const failed = (reason: string, detail: Record<string, string> = {}) =>
  refuse("simulation_failed", reason, detail);

/**
 * Lamports someone sent to the address of an account we create (System-owned, no data) are
 * not an account: our CreateIdempotent tops them up to rent and assigns the address to the
 * token program. That is an opening, not an owner change.
 */
function unopened(ch: AccountChange, created: ReadonlySet<Address>): AccountChange {
  const { pre } = ch;
  if (!created.has(ch.address) || pre === null) return ch;
  if (pre.owner !== SYSTEM_PROGRAM || pre.data.length > 0) return ch;
  return { ...ch, pre: null, preToken: null };
}

function amountOf(token: AccountChange["preToken"]): bigint {
  return token?.amount ?? 0n;
}

function walletOwned(ch: AccountChange, wallet: Address): boolean {
  return ch.preToken?.owner === wallet || ch.postToken?.owner === wallet;
}

/** Delegates, owners and close authorities on every writable account (no approvals, ever). */
function checkAuthorities(changes: readonly AccountChange[], wallet: Address): void {
  for (const ch of changes) {
    const { pre, post, preToken: a, postToken: b } = ch;
    if (pre !== null && post !== null && pre.owner !== post.owner) {
      throw failed("owner_changed", { account: ch.address });
    }
    if (a !== null && b !== null && a.owner !== b.owner) {
      throw failed("owner_changed", { account: ch.address });
    }
    if (b === null) continue;
    if (b.delegate !== null) {
      const raised =
        a === null || a.delegate !== b.delegate || b.delegatedAmount > a.delegatedAmount;
      if (raised) throw failed("delegate", { account: ch.address });
    }
    if (b.closeAuthority !== null && b.closeAuthority !== wallet) {
      if (a === null || a.closeAuthority !== b.closeAuthority) {
        throw failed("close_authority", { account: ch.address });
      }
    }
  }
}

function checkWalletAccounts(changes: readonly AccountChange[], ctx: EffectsContext): void {
  const { wallet, input, output, wsol } = ctx.accounts;
  // Our ATA create made the output the wallet's; any other owner after is an owner change.
  const out = changes.find((ch) => ch.address === output);
  if (out?.postToken != null && out.postToken.owner !== wallet) {
    throw failed("owner_changed", { account: output });
  }
  for (const ch of changes) {
    if (!walletOwned(ch, wallet) || ch.address === wsol) continue;
    if (ch.address === input) {
      if (ch.pre !== null && ch.post === null) throw failed("wallet_account_closed");
      if (amountOf(ch.postToken) - amountOf(ch.preToken) < -ctx.amount) {
        throw failed("input_overspent");
      }
      continue;
    }
    if (ch.address === output) continue;
    if (ch.pre === null && ch.postToken?.owner === wallet) {
      throw failed("delivery_outside_guard", { account: ch.address });
    }
    if (ch.pre !== null && ch.post === null) {
      throw failed("wallet_account_closed", { account: ch.address });
    }
    if (amountOf(ch.postToken) < amountOf(ch.preToken)) {
      throw failed("wallet_account_decreased", { account: ch.address });
    }
  }
}

function checkEscrowEffects(
  n: NormalisedSim,
  changes: readonly AccountChange[],
  ctx: EffectsContext,
  settlement: EscrowSettlement,
): Effects {
  const { wallet, input, output, wsol, sell, buy } = ctx.accounts;
  const swapIx = ctx.instructions.find((ix) => !COMPOSED_PROGRAMS.has(ix.programAddress));
  if (swapIx === undefined) throw failed("escrow_program_missing");
  const escrowPda = changes.find((ch) => ch.address === settlement.escrowAccount);
  if (escrowPda !== undefined) {
    if (
      escrowPda.pre !== null ||
      escrowPda.post === null ||
      escrowPda.post.owner !== swapIx.programAddress
    ) {
      throw failed("escrow_not_created", { account: settlement.escrowAccount });
    }
  }
  const escrowAta = changes.find((ch) => ch.address === settlement.escrowSourceAta);
  if (
    escrowAta?.pre !== null ||
    escrowAta.post === null ||
    escrowAta.postToken === null ||
    escrowAta.postToken.owner !== settlement.escrowAccount ||
    escrowAta.postToken.mint !== sell.mint ||
    escrowAta.postToken.amount !== ctx.amount
  ) {
    throw failed("escrow_amount_mismatch", { account: settlement.escrowSourceAta });
  }
  if (wsol !== null && changes.find((ch) => ch.address === wsol)?.post != null) {
    throw failed("wsol_left_open");
  }
  if (sell.mint !== WSOL_MINT) {
    const inp = changes.find((ch) => ch.address === input);
    const delta = inp === undefined ? 0n : amountOf(inp.postToken) - amountOf(inp.preToken);
    if (delta !== -ctx.amount) throw failed("input_overspent");
  }
  const fee = walletFee(n.sim.balances, wallet);
  if (fee === null) throw refuse("simulation_unavailable", "fee_missing");
  const wsolLocked = sell.mint === WSOL_MINT ? ctx.amount : 0n;
  const escrowAtaRent = escrowAta.post.lamports - wsolLocked;
  const escrowRent = (escrowPda?.post?.lamports ?? 0n) + escrowAtaRent;
  if (escrowAtaRent < 0n || escrowRent > MAX_ESCROW_RENT_LAMPORTS) {
    throw failed("escrow_rent_exceeded");
  }
  const out = n.changes.find((ch) => ch.address === output);
  const outputOpened = changes.find((ch) => ch.address === output)?.pre == null;
  const held = out?.pre?.lamports ?? 0n;
  const topUp = ctx.outputRent > held ? ctx.outputRent - held : 0n;
  const opened = buy.mint !== WSOL_MINT && outputOpened ? topUp : 0n;
  const solBound = wsolLocked + fee + ctx.tip + opened + escrowRent;
  const solSpent = -(ownerDeltas(n.sim.balances, wallet).get(WSOL_MINT) ?? 0n);
  if (solSpent > solBound) throw failed("sol_spend");
  return { delivered: ctx.floor, fee: n.fee, outputDelta: null, solSpent, solBound };
}

export function checkEffects(n: NormalisedSim, ctx: EffectsContext): Effects {
  const { wallet, output, wsol, sell, buy } = ctx.accounts;
  const { balances, inner } = n.sim;
  const created = new Set<Address>(wsol === null ? [output] : [output, wsol]);
  if (ctx.settlement?.kind === "escrow") {
    created.add(ctx.settlement.escrowAccount);
    created.add(ctx.settlement.escrowSourceAta);
  }
  const changes = n.changes.map((ch) => unopened(ch, created));
  checkAuthorities(changes, wallet);
  const walletChange = changes.find((ch) => ch.address === wallet);
  const walletPost = walletChange?.post ?? null;
  if (walletPost === null) throw refuse("simulation_unavailable", "accounts_missing");
  if (walletPost.owner !== SYSTEM_PROGRAM || walletPost.data.length > 0) {
    throw failed("wallet_allocated");
  }
  checkWalletAccounts(changes, ctx);
  if (ctx.settlement?.kind === "escrow") {
    return checkEscrowEffects(n, changes, ctx, ctx.settlement);
  }

  // Evidence of SOL outside the swap: our instructions and their own inner ones, never the
  // swap's inner instructions (a tip or an account opened there is the swap's cost).
  const ours = inner.filter((g) => {
    const top = ctx.instructions[g.index];
    return top !== undefined && COMPOSED_PROGRAMS.has(top.programAddress);
  });
  const evidence = {
    balances,
    instructions: ctx.instructions.map((ix) => ixToParsed(ix)),
    inner: ours,
  };
  const result = deliveredBySwap(evidence, wallet, buy.mint);
  if (!result.ok) {
    if (result.reason === "fee_missing") throw refuse("simulation_unavailable", "fee_missing");
    throw failed("not_delivered");
  }
  const delivered = result.raw;
  if (delivered < ctx.floor) throw failed("below_floor");

  let outputDelta: bigint | null = null;
  if (buy.mint !== WSOL_MINT) {
    const out = changes.find((ch) => ch.address === output);
    if (out === undefined || out.postToken?.owner !== wallet) {
      throw failed("delivery_outside_guard");
    }
    outputDelta = amountOf(out.postToken) - amountOf(out.preToken);
    if (outputDelta !== delivered) throw failed("delivery_outside_guard");
  }
  if (wsol !== null && changes.find((ch) => ch.address === wsol)?.post != null) {
    throw failed("wsol_left_open");
  }

  const fee = walletFee(balances, wallet);
  if (fee === null) throw refuse("simulation_unavailable", "fee_missing");
  // The rent the wallet pays to open the output: the rent minus what the address already held.
  const out = n.changes.find((ch) => ch.address === output);
  const outputOpened = changes.find((ch) => ch.address === output)?.pre == null;
  const held = out?.pre?.lamports ?? 0n;
  const topUp = ctx.outputRent > held ? ctx.outputRent - held : 0n;
  const opened = buy.mint !== WSOL_MINT && outputOpened ? topUp : 0n;
  const solBound = (sell.mint === WSOL_MINT ? ctx.amount : 0n) + fee + ctx.tip + opened;
  const solSpent = -(ownerDeltas(balances, wallet).get(WSOL_MINT) ?? 0n);
  if (solSpent > solBound) throw failed("sol_spend");
  return { delivered: raw(delivered), fee: n.fee, outputDelta, solSpent, solBound };
}
