/**
 * Simulation effects checker for withdraw transactions.
 *
 * Verifies from the RPC simulation's pre/post account states and balance snapshots that:
 * - simulation succeeded within compute limit and reported fee & post accounts;
 * - wallet remains a plain System account with zero data;
 * - no account gained a delegate, raised delegatedAmount, changed owner, or got a foreign closeAuthority;
 * - no extra account lost lamports or changed token balance;
 * - sender is debited by exact amount + fee (+ bounded recipient ATA rent when creating ATA);
 * - recipient is credited by the exact expected amount in the expected mint/account.
 */
import type { Address } from "@solana/kit";
import type { Lamports } from "@upb/core/model/amount";
import { SYSTEM_PROGRAM } from "../../constants";
import type { AccountInfo, SimResult, TokenBalance } from "../../types";
import { refuse } from "../refuse";
import { type AccountChange, present } from "../sim";
import { decodeTokenAccount } from "../token-account";
import {
  type ExpectedTransfer,
  MAX_RECIPIENT_RENT_LAMPORTS,
  RENT_EXEMPT_EMPTY_LAMPORTS,
} from "./types";

export interface TransferSimContext {
  /** Writable accounts in the exact order passed to simulateTransaction. */
  requested: readonly Address[];
  /** Pre-state of every requested writable account (null = did not exist). */
  preState: ReadonlyMap<Address, AccountInfo | null>;
  /** Maximum rent allowed when creating the recipient ATA. */
  maxRecipientRent?: Lamports;
  /** Allow draining sender SOL to exactly 0 lamports after fee (native SOL only). */
  allowDrainToZero?: boolean;
}

export interface TransferEffects {
  fee: Lamports;
  unitsConsumed: bigint;
  senderSolDelta: bigint;
  recipientAmountDelta: bigint;
}

const failed = (reason: string, detail: Record<string, string | number | boolean | null> = {}) =>
  refuse("simulation_failed", reason, detail);

const unavailable = (reason: string) => refuse("simulation_unavailable", reason);

function unopened(ch: AccountChange, created: ReadonlySet<Address>): AccountChange {
  const { pre } = ch;
  if (!created.has(ch.address) || pre === null) return ch;
  if (pre.owner !== SYSTEM_PROGRAM || pre.data.length > 0) return ch;
  return { ...ch, pre: null, preToken: null };
}

function checkAuthorities(changes: readonly AccountChange[]): void {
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
      if (raised) throw failed("delegate_injected", { account: ch.address });
    }
    if (b.closeAuthority !== null && b.closeAuthority !== b.owner) {
      if (a === null || a.closeAuthority !== b.closeAuthority) {
        throw failed("close_authority_changed", { account: ch.address });
      }
    }
  }
}

function tokenByIndex(list: readonly TokenBalance[], index: number): TokenBalance | null {
  return list.find((row) => row.accountIndex === index) ?? null;
}

function checkNoExtraDrains(
  sim: SimResult,
  wallet: Address,
  allowedTokenIndices: ReadonlySet<number>,
): void {
  const { accountKeys, preLamports, postLamports, preTokens, postTokens } = sim.balances;
  if (preLamports.length !== accountKeys.length || postLamports.length !== accountKeys.length) {
    throw unavailable("balances_malformed");
  }
  for (let i = 0; i < accountKeys.length; i++) {
    const addr = accountKeys[i];
    if (addr === undefined || addr === wallet) continue;
    const pre = preLamports[i] ?? 0n;
    const post = postLamports[i] ?? 0n;
    if (post < pre) throw failed("extra_account_drained", { account: addr });
  }
  const indices = new Set<number>([
    ...preTokens.map((t) => t.accountIndex),
    ...postTokens.map((t) => t.accountIndex),
  ]);
  for (const idx of indices) {
    if (allowedTokenIndices.has(idx)) continue;
    const pre = tokenByIndex(preTokens, idx);
    const post = tokenByIndex(postTokens, idx);
    if ((pre?.amount ?? 0n) !== (post?.amount ?? 0n)) {
      throw failed("unexpected_token_change", { account: accountKeys[idx] ?? String(idx) });
    }
  }
}

export function verifyTransferSimulation(
  sim: SimResult,
  expected: ExpectedTransfer,
  context: TransferSimContext,
): TransferEffects {
  if (sim.err !== null) {
    const detail =
      "instructionIndex" in sim.err
        ? { instruction: sim.err.instructionIndex, custom: sim.err.custom }
        : {};
    throw failed("simulation_error", detail);
  }
  const fee = sim.balances.fee;
  if (fee === null) throw unavailable("fee_missing");
  if (sim.unitsConsumed === null) throw unavailable("units_missing");
  if (sim.unitsConsumed > BigInt(expected.computeUnitLimit)) throw failed("compute_exceeded");
  if (sim.accounts.length !== context.requested.length) throw unavailable("accounts_missing");

  const rawChanges: AccountChange[] = context.requested.map((addr, i) => {
    if (!context.preState.has(addr)) throw unavailable("pre_state_missing");
    const pre = present(context.preState.get(addr) ?? null);
    const post = present(sim.accounts[i] ?? null);
    return {
      address: addr,
      pre,
      post,
      preToken: decodeTokenAccount(pre),
      postToken: decodeTokenAccount(post),
    };
  });

  const created = new Set<Address>(
    expected.token?.createRecipientAta ? [expected.token.destinationAta] : [],
  );
  const changes = rawChanges.map((ch) => unopened(ch, created));
  checkAuthorities(changes);

  const walletChange = changes.find((ch) => ch.address === expected.wallet);
  const walletPost = walletChange?.post ?? null;
  if (walletPost === null && !(expected.token === null && context.allowDrainToZero === true)) {
    throw unavailable("accounts_missing");
  }
  if (walletPost !== null && (walletPost.owner !== SYSTEM_PROGRAM || walletPost.data.length > 0)) {
    throw failed("wallet_reassigned");
  }

  const keys = sim.balances.accountKeys;
  const walletIdx = keys.indexOf(expected.wallet);
  if (walletIdx < 0) throw unavailable("wallet_missing_in_balances");
  const senderPreLamports = sim.balances.preLamports[walletIdx];
  const senderPostLamports = sim.balances.postLamports[walletIdx];
  if (senderPreLamports === undefined || senderPostLamports === undefined) {
    throw unavailable("balances_malformed");
  }
  const senderSolDelta = senderPostLamports - senderPreLamports;

  if (expected.token === null) {
    checkNoExtraDrains(sim, expected.wallet, new Set());
    const recipientIdx = keys.indexOf(expected.recipient);
    if (recipientIdx < 0) throw failed("recipient_missing");
    const recPre = sim.balances.preLamports[recipientIdx] ?? 0n;
    const recPost = sim.balances.postLamports[recipientIdx] ?? 0n;
    const recipientDelta = recPost - recPre;
    if (recipientDelta !== expected.amount) throw failed("recipient_delta_mismatch");

    const expectedDebit = expected.amount + fee;
    if (-senderSolDelta > expectedDebit) throw failed("sol_overspent");
    if (-senderSolDelta !== expectedDebit) throw failed("sender_delta_mismatch");
    if (senderPostLamports > 0n && senderPostLamports < RENT_EXEMPT_EMPTY_LAMPORTS) {
      throw failed("below_rent_reserve");
    }
    if (senderPostLamports === 0n && context.allowDrainToZero !== true) {
      throw failed("below_rent_reserve");
    }
    return {
      fee,
      unitsConsumed: sim.unitsConsumed,
      senderSolDelta,
      recipientAmountDelta: recipientDelta,
    };
  }

  const t = expected.token;
  const srcIdx = keys.indexOf(t.sourceAta);
  const dstIdx = keys.indexOf(t.destinationAta);
  if (srcIdx < 0 || dstIdx < 0) throw failed("token_accounts_missing");
  checkNoExtraDrains(sim, expected.wallet, new Set([srcIdx, dstIdx]));

  const srcChange = changes.find((ch) => ch.address === t.sourceAta);
  const dstChange = changes.find((ch) => ch.address === t.destinationAta);
  if (
    srcChange?.preToken == null ||
    srcChange.postToken == null ||
    srcChange.preToken.owner !== expected.wallet ||
    srcChange.preToken.mint !== expected.mint ||
    srcChange.postToken.owner !== expected.wallet ||
    srcChange.postToken.mint !== expected.mint ||
    srcChange.postToken.program !== t.tokenProgram
  ) {
    throw failed("source_account_mismatch");
  }
  if (srcChange.preToken.amount - srcChange.postToken.amount !== expected.amount) {
    throw failed("sender_delta_mismatch");
  }

  if (
    dstChange?.postToken == null ||
    dstChange.postToken.owner !== expected.recipient ||
    dstChange.postToken.mint !== expected.mint ||
    dstChange.postToken.program !== t.tokenProgram
  ) {
    throw failed("recipient_account_mismatch");
  }
  if (
    dstChange.preToken !== null &&
    (dstChange.preToken.owner !== expected.recipient || dstChange.preToken.mint !== expected.mint)
  ) {
    throw failed("recipient_account_mismatch");
  }
  const recipientTokenDelta = dstChange.postToken.amount - (dstChange.preToken?.amount ?? 0n);
  if (recipientTokenDelta !== expected.amount) throw failed("recipient_delta_mismatch");

  const snapSrcPre = tokenByIndex(sim.balances.preTokens, srcIdx);
  const snapSrcPost = tokenByIndex(sim.balances.postTokens, srcIdx);
  const snapDstPre = tokenByIndex(sim.balances.preTokens, dstIdx);
  const snapDstPost = tokenByIndex(sim.balances.postTokens, dstIdx);
  if (
    snapSrcPre === null ||
    snapSrcPost === null ||
    snapSrcPre.amount - snapSrcPost.amount !== expected.amount ||
    snapDstPost === null ||
    snapDstPost.amount - (snapDstPre?.amount ?? 0n) !== expected.amount
  ) {
    throw failed("balance_snapshot_mismatch");
  }

  const maxRent = context.maxRecipientRent ?? MAX_RECIPIENT_RENT_LAMPORTS;
  const dstLamportDelta =
    (sim.balances.postLamports[dstIdx] ?? 0n) - (sim.balances.preLamports[dstIdx] ?? 0n);
  if (dstLamportDelta < 0n) throw failed("extra_account_drained", { account: t.destinationAta });
  if (!t.createRecipientAta && dstLamportDelta > 0n) throw failed("unexpected_rent_paid");
  if (t.createRecipientAta && dstLamportDelta > maxRent) throw failed("rent_exceeded");

  const expectedSolDebit = fee + dstLamportDelta;
  if (-senderSolDelta > expectedSolDebit) throw failed("sol_overspent");
  if (-senderSolDelta !== expectedSolDebit) throw failed("sender_delta_mismatch");

  return {
    fee,
    unitsConsumed: sim.unitsConsumed,
    senderSolDelta,
    recipientAmountDelta: recipientTokenDelta,
  };
}
