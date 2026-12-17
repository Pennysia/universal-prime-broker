/**
 * Value rules (design 3.5): what each grammar slot may contain, compared with accounts we
 * derive ourselves. Every comparison goes through `is`, which only a static key can pass, so
 * a wallet, guarded account, wSOL account, memory PDA, mint, program or tip account hidden in
 * a lookup table fails here by construction.
 *
 * - exactly one signature, the wallet's, as fee payer;
 * - priority fee ⌈limit × price / 10^6⌉ ≤ 0.001 SOL, limit ≤ 1,400,000;
 * - setup is exactly: create the output ATA; when selling SOL also create the wSOL ATA, move
 *   exactly `amount` into it and sync it; payer = owner = the wallet;
 * - guard writes snapshot the input (memory 0) and the output (memory 1); the output assert is
 *   exactly the reviewed floor, the input assert exactly −amount; memories close 1 then 0;
 * - tidy closes the wSOL ATA to the wallet when SOL is on either side, and nothing else;
 * - the tip is present exactly when Sender is on: 5,000..10,000 lamports from the wallet to a
 *   published Sender tip account.
 */
import type { Address } from "@solana/kit";
import {
  MAX_COMPUTE_UNIT_LIMIT,
  priorityLamports,
  withinPriorityCap,
  withinProtocolFeeCap,
} from "@upb/core/fees";
import { type Lamports, microLamportsPerCu, type Raw } from "@upb/core/model/amount";
import {
  MAX_TIP_LAMPORTS,
  MEV_PROTECT_MAX_TIP_LAMPORTS,
  SENDER_MAX_MIN_TIP_LAMPORTS,
  SENDER_MIN_TIP_LAMPORTS,
  SENDER_TIP_ACCOUNTS,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../../constants";
import type { EscrowSettlement, ProtocolFeeTransfer } from "../../types";
import type { Leg, OrderAccounts } from "../compose";
import type { Memory } from "../lighthouse";
import { refuse } from "../refuse";
import { type Decoded, type DecodedMessage, is } from "./decode";
import type { SetupIx, Shape } from "./grammar";

export interface PolicyContext {
  accounts: OrderAccounts;
  amount: Raw;
  /** The reviewed floor the user saw. */
  floor: Raw;
  /** "required" for standard Sender SWQOS, "mev_protect" for Sender Max (0.001 SOL), "off" when disabled. */
  tip: "required" | "mev_protect" | "off";
  /** Present only for async on-chain escrow intent swaps. */
  settlement?: EscrowSettlement | null;
  /** Optional bounded (<= 1.00%) protocol/provider fee transfer. */
  protocolFee?: ProtocolFeeTransfer | null;
}

export interface ValueFacts {
  limit: number;
  priority: Lamports;
  tip: { account: Address; lamports: bigint } | null;
}

type Of<K extends Decoded["kind"]> = Extract<Decoded, { kind: K }>;

function fail(reason: string): never {
  throw refuse("policy_refused", reason);
}

function ataCreateOk(ix: SetupIx | undefined, wallet: Address, ata: Address, leg: Leg): boolean {
  return (
    ix?.kind === "ata_create" &&
    is(ix.payer, wallet) &&
    is(ix.ata, ata) &&
    is(ix.owner, wallet) &&
    ix.mint.static &&
    ix.mint.address === (leg.mint as string) &&
    is(ix.tokenProgram, leg.program)
  );
}

function checkSetup(setup: readonly SetupIx[], ctx: PolicyContext): void {
  const { wallet, output, wsol, buy, sell } = ctx.accounts;
  if (!ataCreateOk(setup[0], wallet, output, buy)) fail("setup");
  if (sell.mint !== WSOL_MINT) {
    if (setup.length !== 1) fail("setup");
    return;
  }
  const [, create, transfer, sync, ...rest] = setup;
  if (wsol === null || rest.length !== 0) fail("setup");
  if (!ataCreateOk(create, wallet, wsol, sell)) fail("setup");
  const fee = ctx.protocolFee ?? null;
  const expectedWrap = fee?.kind === "input_sol" ? ctx.amount - fee.amount : ctx.amount;
  const wrapOk =
    transfer?.kind === "sol_transfer" &&
    is(transfer.from, wallet) &&
    is(transfer.to, wsol) &&
    transfer.lamports === expectedWrap;
  if (!wrapOk) fail("wrap");
  if (sync?.kind !== "sync_native" || sync.program !== TOKEN_PROGRAM || !is(sync.account, wsol)) {
    fail("wrap");
  }
}

function tokenFeeOk(
  ix: Of<"token_transfer"> | null,
  fee: ProtocolFeeTransfer,
  source: Address,
  wallet: Address,
  leg: Leg,
): boolean {
  if (ix === null || ix.program !== leg.program) return false;
  if (!is(ix.source, source) || !is(ix.destination, fee.destination) || !is(ix.authority, wallet)) {
    return false;
  }
  if (ix.amount !== fee.amount) return false;
  if (ix.mint !== null && (!ix.mint.static || ix.mint.address !== (leg.mint as string))) {
    return false;
  }
  return true;
}

function checkProtocolFee(shape: Shape, ctx: PolicyContext): void {
  const fee = ctx.protocolFee ?? null;
  if (fee === null) {
    if (shape.preFee !== null || shape.postFee !== null) fail("protocol_fee");
    return;
  }
  if (ctx.settlement?.kind === "escrow") fail("protocol_fee");
  if (fee.amount <= 0n) fail("protocol_fee");
  const { wallet, input, output, sell, buy } = ctx.accounts;
  if (fee.kind === "input_sol") {
    if (
      sell.mint !== WSOL_MINT ||
      fee.amount >= ctx.amount ||
      !withinProtocolFeeCap(fee.amount, ctx.amount) ||
      shape.postFee !== null ||
      shape.preFee?.kind !== "sol_transfer" ||
      !is(shape.preFee.from, wallet) ||
      !is(shape.preFee.to, fee.destination) ||
      shape.preFee.lamports !== fee.amount
    ) {
      fail("protocol_fee");
    }
    return;
  }
  if (fee.kind === "input_token") {
    if (
      fee.amount >= ctx.amount ||
      !withinProtocolFeeCap(fee.amount, ctx.amount) ||
      shape.postFee !== null ||
      shape.preFee?.kind !== "token_transfer" ||
      !tokenFeeOk(shape.preFee, fee, input, wallet, sell)
    ) {
      fail("protocol_fee");
    }
    return;
  }
  if (
    !withinProtocolFeeCap(fee.amount, ctx.floor) ||
    shape.preFee !== null ||
    !tokenFeeOk(shape.postFee, fee, output, wallet, buy)
  ) {
    fail("protocol_fee");
  }
}

function writeOk(w: Of<"guard_write">, wallet: Address, memory: Memory, source: Address) {
  return (
    w.id === memory.id &&
    w.bump === memory.bump &&
    is(w.payer, wallet) &&
    is(w.memory, memory.address) &&
    is(w.source, source)
  );
}

function closeOk(c: Of<"guard_close">, wallet: Address, memory: Memory) {
  return (
    c.id === memory.id &&
    c.bump === memory.bump &&
    is(c.payer, wallet) &&
    is(c.memory, memory.address)
  );
}

function checkGuards(shape: Shape, ctx: PolicyContext): void {
  const { wallet, input, output, memory } = ctx.accounts;
  const [mem0, mem1] = memory;
  if (ctx.settlement?.kind === "escrow") {
    if (shape.writes.length !== 1 || shape.asserts.length !== 1 || shape.closes.length !== 1) {
      fail("grammar");
    }
    if (!writeOk(shape.writes[0], wallet, mem0, input)) fail("guard_write");
    const [inp] = shape.asserts;
    if (!(is(inp.memory, mem0.address) && is(inp.account, input) && inp.value === -ctx.amount)) {
      fail("input_guard");
    }
    if (!closeOk(shape.closes[0], wallet, mem0)) fail("guard_close");
    return;
  }
  if (shape.writes.length !== 2 || shape.asserts.length !== 2 || shape.closes.length !== 2) {
    fail("grammar");
  }
  if (!writeOk(shape.writes[0], wallet, mem0, input)) fail("guard_write");
  if (!writeOk(shape.writes[1], wallet, mem1, output)) fail("guard_write");
  const fee = ctx.protocolFee ?? null;
  const expectedInputDelta =
    fee?.kind === "input_sol" || fee?.kind === "input_token"
      ? -(ctx.amount - fee.amount)
      : -ctx.amount;
  const [out, inp] = shape.asserts;
  if (!(is(out.memory, mem1.address) && is(out.account, output) && out.value === ctx.floor)) {
    fail("output_guard");
  }
  if (
    !(is(inp.memory, mem0.address) && is(inp.account, input) && inp.value === expectedInputDelta)
  ) {
    fail("input_guard");
  }
  if (!closeOk(shape.closes[0], wallet, mem1) || !closeOk(shape.closes[1], wallet, mem0)) {
    fail("guard_close");
  }
}

function checkTidy(tidy: readonly Of<"close_account">[], ctx: PolicyContext): void {
  const { wallet, wsol } = ctx.accounts;
  if (wsol === null) {
    if (tidy.length !== 0) fail("tidy");
    return;
  }
  const [close, ...rest] = tidy;
  const ok =
    close !== undefined &&
    rest.length === 0 &&
    close.program === TOKEN_PROGRAM &&
    is(close.account, wsol) &&
    is(close.destination, wallet) &&
    is(close.owner, wallet);
  if (!ok) fail("tidy");
}

function checkTip(tip: Of<"sol_transfer"> | null, ctx: PolicyContext): ValueFacts["tip"] {
  if (ctx.tip === "off") {
    if (tip !== null) fail("tip");
    return null;
  }
  if (tip === null || !is(tip.from, ctx.accounts.wallet)) fail("tip");
  if (!tip.to.static || !SENDER_TIP_ACCOUNTS.includes(tip.to.address)) fail("tip_account");
  const minTip = ctx.tip === "mev_protect" ? SENDER_MAX_MIN_TIP_LAMPORTS : SENDER_MIN_TIP_LAMPORTS;
  const maxTip = ctx.tip === "mev_protect" ? MEV_PROTECT_MAX_TIP_LAMPORTS : MAX_TIP_LAMPORTS;
  if (tip.lamports < minTip || tip.lamports > maxTip) fail("tip_amount");
  return { account: tip.to.address, lamports: tip.lamports };
}

export function checkValues(message: DecodedMessage, shape: Shape, ctx: PolicyContext): ValueFacts {
  const { wallet } = ctx.accounts;
  const [payer] = message.keys;
  const signers = message.keys.filter((k) => k.signer);
  // Signers are the first header.signers keys, so one signer that is not read-only is the
  // wallet as a writable fee payer.
  if (message.header.readonlySigners !== 0) fail("signers");
  if (signers.length !== 1 || payer === undefined || !is(payer, wallet)) fail("signers");
  const limit = shape.limit.units;
  if (limit <= 0 || limit > MAX_COMPUTE_UNIT_LIMIT) fail("compute_limit");
  const priority = priorityLamports(limit, microLamportsPerCu(shape.price.microLamportsPerCu));
  if (!withinPriorityCap(priority)) fail("priority_cap");
  checkSetup(shape.setup, ctx);
  checkProtocolFee(shape, ctx);
  checkGuards(shape, ctx);
  checkTidy(shape.tidy, ctx);
  return { limit, priority, tip: checkTip(shape.tip, ctx) };
}
