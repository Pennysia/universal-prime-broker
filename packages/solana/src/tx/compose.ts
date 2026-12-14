/**
 * The composer (design 3.5): one v0 instruction list per order, in this order and no other:
 *
 *   budget       SetComputeUnitLimit, SetComputeUnitPrice
 *   setup*       CreateIdempotent(output ATA, or the wSOL ATA when buying SOL);
 *                selling SOL: CreateIdempotent(wSOL ATA), Transfer(amount), SyncNative
 *   guardWrite   MemoryWrite(id 0, input account), MemoryWrite(id 1, output account)
 *   swap         the provider's single swap instruction
 *   guardAssert  AssertAccountDelta(mem 1, output, ≥ +floor),
 *                AssertAccountDelta(mem 0, input, ≥ −amount)
 *   guardClose   MemoryClose(1), MemoryClose(0)
 *   tidy*        CloseAccount(wSOL ATA → wallet) when SOL is on either side
 *   tip?         Transfer(wallet → Sender tip account)
 *
 * Provider setup and cleanup are discarded: only `parts.swap` is used. Every account we
 * compare is derived here from the wallet and the mints, and the output floor is the reviewed
 * floor, signed exactly.
 */
import type { Address } from "@solana/kit";
import { withinProtocolFeeCap } from "@upb/core/fees";
import type { Mint, Raw } from "@upb/core/model/amount";
import { TOKEN_PROGRAM, WSOL_MINT } from "../constants";
import type { Ix, ProtocolFeeTransfer, SwapParts } from "../types";
import { deriveAta, isTokenProgram } from "./ata";
import {
  closeAccount,
  createAtaIdempotent,
  setComputeUnitLimit,
  setComputeUnitPrice,
  systemTransfer,
  tipTransfer,
  tokenTransfer,
  tokenTransferChecked,
  wrapSol,
} from "./builders";
import type { ComputeBudget } from "./compute";
import {
  assertTokenDelta,
  deriveMemory,
  type Memory,
  memoryClose,
  memoryWrite,
} from "./lighthouse";
import { refuse } from "./refuse";

/** One side of the order: a mint (SOL as the wSOL mint) and its token program. */
export interface Leg {
  mint: Mint;
  program: Address;
}

/** Every account the policy and the effects compare, derived from the wallet and the mints. */
export interface OrderAccounts {
  wallet: Address;
  sell: Leg;
  buy: Leg;
  /** Spent from: the sell ATA, or the wSOL ATA when selling SOL. */
  input: Address;
  /** Delivered to: the buy ATA, or the wSOL ATA when buying SOL. */
  output: Address;
  /** The wallet's wSOL ATA when SOL is on either side; else null. */
  wsol: Address | null;
  /** Memory 0 guards the input, memory 1 the output. */
  memory: readonly [Memory, Memory];
}

export interface Tip {
  account: Address;
  lamports: bigint;
}

export interface ComposeInput {
  wallet: Address;
  sell: Leg;
  buy: Leg;
  amount: Raw;
  /** The reviewed floor the user saw; the output guard asserts exactly this. */
  floor: Raw;
  parts: SwapParts;
  budget: ComputeBudget;
  /** null when sending through Sender is off. */
  tip: Tip | null;
}

export interface Composed {
  instructions: Ix[];
  accounts: OrderAccounts;
}

function checkLeg(leg: Leg): void {
  if (!isTokenProgram(leg.program)) throw refuse("policy_refused", "token_program");
  if (leg.mint === WSOL_MINT && leg.program !== TOKEN_PROGRAM) {
    throw refuse("policy_refused", "token_program");
  }
}

export async function orderAccounts(wallet: Address, sell: Leg, buy: Leg): Promise<OrderAccounts> {
  checkLeg(sell);
  checkLeg(buy);
  if (sell.mint === buy.mint) throw refuse("policy_refused", "same_mint");
  const ata = (leg: Leg) => deriveAta(wallet, leg.mint, leg.program);
  const solSide = sell.mint === WSOL_MINT ? sell : buy.mint === WSOL_MINT ? buy : null;
  const [input, output, wsol, mem0, mem1] = await Promise.all([
    ata(sell),
    ata(buy),
    solSide === null ? null : ata(solSide),
    deriveMemory(wallet, 0),
    deriveMemory(wallet, 1),
  ]);
  return { wallet, sell, buy, input, output, wsol, memory: [mem0, mem1] };
}

function setup(accounts: OrderAccounts, amount: Raw): Ix[] {
  const { wallet, buy, output, wsol } = accounts;
  const out: Ix[] = [
    createAtaIdempotent({
      payer: wallet,
      ata: output,
      owner: wallet,
      mint: buy.mint,
      tokenProgram: buy.program,
    }),
  ];
  if (accounts.sell.mint === WSOL_MINT && wsol !== null) {
    out.push(
      createAtaIdempotent({
        payer: wallet,
        ata: wsol,
        owner: wallet,
        mint: WSOL_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
      ...wrapSol(wallet, wsol, amount),
    );
  }
  return out;
}

function buildTokenFeeIx(fee: ProtocolFeeTransfer, source: Address, wallet: Address, leg: Leg): Ix {
  const tokenProgram = fee.tokenProgram ?? leg.program;
  if (tokenProgram !== leg.program) throw refuse("policy_refused", "protocol_fee_program");
  if (fee.mint !== undefined && fee.decimals !== undefined) {
    if (fee.mint !== leg.mint) throw refuse("policy_refused", "protocol_fee_mint");
    return tokenTransferChecked({
      source,
      mint: fee.mint,
      destination: fee.destination,
      authority: wallet,
      amount: fee.amount,
      decimals: fee.decimals,
      tokenProgram,
    });
  }
  return tokenTransfer({
    source,
    destination: fee.destination,
    authority: wallet,
    amount: fee.amount,
    tokenProgram,
  });
}

function protocolFeeIxs(
  fee: ProtocolFeeTransfer | undefined,
  accounts: OrderAccounts,
  amount: Raw,
  floor: Raw,
  escrow: boolean,
): { wrapAmount: Raw; guardInputAmount: Raw; preFee: Ix[]; postFee: Ix[] } {
  if (fee === undefined) {
    return { wrapAmount: amount, guardInputAmount: amount, preFee: [], postFee: [] };
  }
  if (escrow) throw refuse("policy_refused", "protocol_fee_escrow");
  if (fee.amount <= 0n) throw refuse("policy_refused", "protocol_fee_amount");
  if (fee.kind === "input_sol") {
    if (accounts.sell.mint !== WSOL_MINT || fee.amount >= amount) {
      throw refuse("policy_refused", "protocol_fee_amount");
    }
    if (!withinProtocolFeeCap(fee.amount, amount)) {
      throw refuse("policy_refused", "protocol_fee_cap");
    }
    const netIn = (amount - fee.amount) as Raw;
    return {
      wrapAmount: netIn,
      guardInputAmount: netIn,
      preFee: [systemTransfer(accounts.wallet, fee.destination, fee.amount)],
      postFee: [],
    };
  }
  if (fee.kind === "input_token") {
    if (fee.amount >= amount || !withinProtocolFeeCap(fee.amount, amount)) {
      throw refuse("policy_refused", "protocol_fee_cap");
    }
    const netIn = (amount - fee.amount) as Raw;
    return {
      wrapAmount: amount,
      guardInputAmount: netIn,
      preFee: [buildTokenFeeIx(fee, accounts.input, accounts.wallet, accounts.sell)],
      postFee: [],
    };
  }
  if (!withinProtocolFeeCap(fee.amount, floor)) {
    throw refuse("policy_refused", "protocol_fee_cap");
  }
  return {
    wrapAmount: amount,
    guardInputAmount: amount,
    preFee: [],
    postFee: [buildTokenFeeIx(fee, accounts.output, accounts.wallet, accounts.buy)],
  };
}

export async function compose(input: ComposeInput): Promise<Composed> {
  const { wallet, amount, floor, parts } = input;
  if (amount <= 0n) throw refuse("policy_refused", "amount");
  if (floor <= 0n) throw refuse("policy_refused", "floor");
  if (parts.providerMin < floor) throw refuse("offer_unavailable", "provider_min_below_floor");
  const accounts = await orderAccounts(wallet, input.sell, input.buy);
  if (parts.sourceAccount !== accounts.input) throw refuse("policy_refused", "source_account");
  if (parts.destinationAccount !== accounts.output) {
    throw refuse("policy_refused", "destination_account");
  }
  const [mem0, mem1] = accounts.memory;
  const escrow = parts.settlement?.kind === "escrow";
  const feePlan = protocolFeeIxs(parts.protocolFee, accounts, amount, floor, escrow);
  const instructions: Ix[] = escrow
    ? [
        setComputeUnitLimit(input.budget.limit),
        setComputeUnitPrice(input.budget.price),
        ...setup(accounts, amount),
        memoryWrite(wallet, mem0, accounts.input),
        parts.swap,
        assertTokenDelta(mem0.address, accounts.input, -amount),
        memoryClose(wallet, mem0),
      ]
    : [
        setComputeUnitLimit(input.budget.limit),
        setComputeUnitPrice(input.budget.price),
        ...setup(accounts, feePlan.wrapAmount),
        ...feePlan.preFee,
        memoryWrite(wallet, mem0, accounts.input),
        memoryWrite(wallet, mem1, accounts.output),
        parts.swap,
        ...feePlan.postFee,
        assertTokenDelta(mem1.address, accounts.output, floor),
        assertTokenDelta(mem0.address, accounts.input, -feePlan.guardInputAmount),
        memoryClose(wallet, mem1),
        memoryClose(wallet, mem0),
      ];
  if (accounts.wsol !== null) instructions.push(closeAccount(accounts.wsol, wallet, wallet));
  if (input.tip !== null) {
    instructions.push(tipTransfer(wallet, input.tip.account, input.tip.lamports));
  }
  return { instructions, accounts };
}
