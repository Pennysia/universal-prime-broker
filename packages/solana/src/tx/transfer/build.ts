/**
 * Sign-only SOL and SPL / Token-2022 withdraw transaction builder.
 *
 * Composes one minimal v0 transaction with the wallet as fee payer and sole signer:
 *   SOL:   SetComputeUnitLimit · SetComputeUnitPrice · System Transfer(wallet -> recipient)
 *   Token: SetComputeUnitLimit · SetComputeUnitPrice
 *          · [ATA CreateIdempotent(payer wallet, owner recipient)]  (only when needed)
 *          · TransferChecked(wallet ATA -> recipient ATA, exact amount & mint decimals)
 */
import { type Address, address } from "@solana/kit";
import { MAX_COMPUTE_UNIT_LIMIT, priorityLamports, withinPriorityCap } from "@upb/core/fees";
import {
  isAddress,
  type Lamports,
  lamports,
  MAX_DECIMALS,
  type Mint,
  type Raw,
  U64_MAX,
} from "@upb/core/model/amount";
import { SPL_ACCOUNT_RENT, TOKEN_2022_ACCOUNT_RENT } from "../../constants";
import { type MintScreen, screenMint } from "../../read/mints";
import type { AccountInfo, Ix } from "../../types";
import { deriveAta, isTokenProgram, tokenProgramOf } from "../ata";
import {
  createAtaIdempotent,
  setComputeUnitLimit,
  setComputeUnitPrice,
  systemTransfer,
  u64le,
} from "../builders";
import { compileV0 } from "../compile";
import { refuse } from "../refuse";
import { unsignedTransaction } from "../serialize";
import {
  assertOnCurveAddress,
  type BuiltWithdrawTx,
  type ExpectedTransfer,
  MAX_RECIPIENT_RENT_LAMPORTS,
  NATIVE_SOL_MINT,
  RENT_EXEMPT_EMPTY_LAMPORTS,
  SPL_TRANSFER_CHECKED,
  TRANSFER_PRICE_MICROLAMPORTS,
  transferComputeUnits,
  transferNetworkFee,
  type WithdrawBudget,
  type WithdrawInput,
} from "./types";

/** Screens a mint account for withdraw safety (decimals, program, Token-2022 extensions). */
export function screenWithdrawMint(mint: Mint, account: AccountInfo | null): MintScreen {
  return screenMint(mint, account);
}

/** Encodes an SPL Token / Token-2022 TransferChecked instruction (tag 12). */
export function transferCheckedIx(input: {
  source: Address;
  mint: Mint;
  destination: Address;
  owner: Address;
  amount: Raw;
  decimals: number;
  tokenProgram: Address;
}): Ix {
  if (!isTokenProgram(input.tokenProgram)) throw refuse("policy_refused", "token_program");
  if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > MAX_DECIMALS) {
    throw refuse("policy_refused", "invalid_decimals");
  }
  if (input.amount <= 0n || input.amount > U64_MAX) {
    throw refuse("policy_refused", "invalid_amount");
  }
  return {
    programAddress: input.tokenProgram,
    accounts: [
      { address: input.source, role: "w" },
      { address: address(input.mint), role: "r" },
      { address: input.destination, role: "w" },
      { address: input.owner, role: "rs" },
    ],
    data: Uint8Array.from([SPL_TRANSFER_CHECKED, ...u64le(input.amount), input.decimals]),
  };
}

function resolveBudget(isToken: boolean, custom?: WithdrawBudget): WithdrawBudget {
  const limit = custom?.limit ?? transferComputeUnits(isToken);
  const price = custom?.price ?? TRANSFER_PRICE_MICROLAMPORTS;
  if (!Number.isInteger(limit) || limit <= 0 || limit > MAX_COMPUTE_UNIT_LIMIT) {
    throw refuse("policy_refused", "compute_limit");
  }
  if (!withinPriorityCap(priorityLamports(limit, price))) {
    throw refuse("policy_refused", "priority_cap");
  }
  return { limit, price };
}

function checkRentReserve(input: WithdrawInput, networkFee: Lamports): void {
  if (input.senderLamports === undefined) return;
  if (input.token === null) {
    const remaining = input.senderLamports - input.amount - networkFee;
    if (remaining < 0n) throw refuse("policy_refused", "insufficient_sol");
    if (remaining === 0n) {
      if (input.allowDrainToZero !== true) throw refuse("policy_refused", "below_rent_reserve");
      return;
    }
    if (remaining < RENT_EXEMPT_EMPTY_LAMPORTS) {
      throw refuse("policy_refused", "below_rent_reserve");
    }
    return;
  }
  const ataRent = input.token.createRecipientAta
    ? (input.token.recipientRent ??
      lamports(input.token.program === "token-2022" ? TOKEN_2022_ACCOUNT_RENT : SPL_ACCOUNT_RENT))
    : 0n;
  if (ataRent > MAX_RECIPIENT_RENT_LAMPORTS) throw refuse("policy_refused", "rent_exceeded");
  const remaining = input.senderLamports - networkFee - ataRent;
  if (remaining < 0n) throw refuse("policy_refused", "insufficient_sol");
  if (remaining < RENT_EXEMPT_EMPTY_LAMPORTS) {
    throw refuse("policy_refused", "below_rent_reserve");
  }
}

export async function buildWithdrawTx(input: WithdrawInput): Promise<BuiltWithdrawTx> {
  const wallet = assertOnCurveAddress(input.wallet, "invalid_wallet");
  const recipient = assertOnCurveAddress(input.recipient, "invalid_recipient");
  if (wallet === recipient) throw refuse("policy_refused", "self_transfer");
  if (!isAddress(input.mint)) throw refuse("policy_refused", "invalid_mint");
  if (input.amount <= 0n || input.amount > U64_MAX) {
    throw refuse("policy_refused", "invalid_amount");
  }
  if (!isAddress(input.blockhash)) throw refuse("policy_refused", "invalid_blockhash");

  const isToken = input.token !== null;
  const budget = resolveBudget(isToken, input.budget);
  const networkFee = transferNetworkFee(isToken, budget);
  checkRentReserve(input, networkFee);

  const instructions: Ix[] = [setComputeUnitLimit(budget.limit), setComputeUnitPrice(budget.price)];
  let expected: ExpectedTransfer;
  let writable: Address[];

  if (input.token === null) {
    if (input.mint !== NATIVE_SOL_MINT) throw refuse("policy_refused", "mint_mismatch");
    instructions.push(systemTransfer(wallet, recipient, input.amount));
    writable = [wallet, recipient];
    expected = {
      wallet,
      recipient,
      mint: input.mint,
      amount: input.amount,
      token: null,
      computeUnitLimit: budget.limit,
      computeUnitPrice: budget.price,
    };
  } else {
    const t = input.token;
    if (!Number.isInteger(t.decimals) || t.decimals < 0 || t.decimals > MAX_DECIMALS) {
      throw refuse("policy_refused", "invalid_decimals");
    }
    if (t.mintAccount !== undefined) {
      const screen = screenWithdrawMint(input.mint, t.mintAccount);
      if (!screen.ok) {
        throw refuse("policy_refused", "unsupported_mint", {
          mintReason: screen.reason,
          extension: screen.refused?.name ?? null,
        });
      }
      if (screen.info.program !== t.program)
        throw refuse("policy_refused", "token_program_mismatch");
      if (screen.info.decimals !== t.decimals) throw refuse("policy_refused", "decimals_mismatch");
    }
    const tokenProgram = tokenProgramOf(t.program);
    const [sourceAta, destinationAta] = await Promise.all([
      deriveAta(wallet, input.mint, tokenProgram),
      deriveAta(recipient, input.mint, tokenProgram),
    ]);
    if (t.createRecipientAta) {
      instructions.push(
        createAtaIdempotent({
          payer: wallet,
          ata: destinationAta,
          owner: recipient,
          mint: input.mint,
          tokenProgram,
        }),
      );
    }
    instructions.push(
      transferCheckedIx({
        source: sourceAta,
        mint: input.mint,
        destination: destinationAta,
        owner: wallet,
        amount: input.amount,
        decimals: t.decimals,
        tokenProgram,
      }),
    );
    writable = [wallet, sourceAta, destinationAta];
    expected = {
      wallet,
      recipient,
      mint: input.mint,
      amount: input.amount,
      token: {
        program: t.program,
        tokenProgram,
        decimals: t.decimals,
        sourceAta,
        destinationAta,
        createRecipientAta: t.createRecipientAta,
      },
      computeUnitLimit: budget.limit,
      computeUnitPrice: budget.price,
    };
  }

  const allKeys = new Set<Address>([wallet]);
  for (const ix of instructions) {
    allKeys.add(ix.programAddress);
    for (const acc of ix.accounts) allKeys.add(acc.address);
  }
  const compiled = compileV0({
    payer: wallet,
    instructions,
    blockhash: input.blockhash,
    tables: [],
    keepStatic: allKeys,
  });

  return {
    message: compiled.message,
    unsignedWire: unsignedTransaction(compiled.message),
    instructions,
    writable,
    expected,
    networkFee,
  };
}
