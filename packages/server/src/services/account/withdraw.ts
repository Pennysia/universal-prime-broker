/**
 * Sign-only withdraw orchestration: build (chain read -> buildWithdrawTx -> policy -> simulate
 * -> effects check) and submit (exact-bytes + Ed25519 check -> own wire -> broadcast).
 */
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import {
  type Lamports,
  lamports,
  type Mint,
  type Raw,
  type UnixMs,
  unixMs,
  type Wallet,
} from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import { SOL_DECIMALS, WSOL_MINT } from "@upb/solana/constants";
import { broadcast } from "@upb/solana/send/broadcast";
import type { Sender } from "@upb/solana/send/sender";
import { signedTransaction } from "@upb/solana/tx/serialize";
import { buildWithdrawTx } from "@upb/solana/tx/transfer/build";
import { verifyTransferSimulation } from "@upb/solana/tx/transfer/effects";
import { checkTransferPolicy } from "@upb/solana/tx/transfer/policy";
import { verifySigned } from "@upb/solana/tx/verify-signed";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import {
  WITHDRAW_TICKET_TTL_MS,
  type WithdrawSummary,
  type WithdrawTicketStore,
} from "./ticket-store";
import { prepareTokenWithdraw } from "./withdraw-token";

export interface WithdrawBuildDeps {
  readonly rpc: Pick<
    Rpc,
    | "getLatestBlockhash"
    | "getMultipleAccounts"
    | "getMinimumBalanceForRentExemption"
    | "simulateTransaction"
  >;
  readonly random: RandomFn;
  readonly tickets: WithdrawTicketStore;
  readonly ttlMs?: number;
}

export interface WithdrawBuildInput {
  readonly wallet: Wallet;
  readonly recipient: Wallet;
  readonly mint: Mint;
  readonly amount: Raw;
  readonly allowDrainToZero?: boolean;
}

export interface WithdrawBuildResult {
  readonly ticketId: string;
  readonly messageBase64: string;
  readonly transactionBase64: string;
  readonly expiresAt: UnixMs;
  readonly lastValidBlockHeight: bigint;
  readonly summary: WithdrawSummary;
}

export interface WithdrawSubmitDeps {
  readonly rpc: Pick<Rpc, "sendTransaction">;
  readonly sender: Sender | null;
  readonly tickets: WithdrawTicketStore;
}

export interface WithdrawSubmitInput {
  readonly ticketId: string;
  readonly signedTransaction: string;
}

export interface WithdrawSubmitResult {
  readonly signature: string;
  readonly status: "submitted";
}

function newTicketId(random: RandomFn): string {
  const bytes = random(16);
  if (bytes.length !== 16) throw new RangeError("random: expected 16 bytes");
  return `w_${Buffer.from(bytes).toString("base64url")}`;
}

/** Verifies exact bytes `[0x01, sig(64), storedMessage]` and Ed25519 signature over storedMessage. */
export async function verifyExactBytes(
  signed: Uint8Array,
  storedMessage: Uint8Array,
  wallet: Address,
): Promise<Uint8Array> {
  return verifySigned(signed, storedMessage, wallet);
}

function storeTicket(
  deps: WithdrawBuildDeps,
  input: WithdrawBuildInput,
  built: Awaited<ReturnType<typeof buildWithdrawTx>>,
  estimatedFeeLamports: Lamports,
  meta: {
    decimals: number;
    isNativeSol: boolean;
    createRecipientAta: boolean;
    recipientRentLamports: Lamports;
    lastValidBlockHeight: bigint;
    now: UnixMs;
  },
): WithdrawBuildResult {
  const ticketId = newTicketId(deps.random);
  const expiresAt = unixMs(meta.now + (deps.ttlMs ?? WITHDRAW_TICKET_TTL_MS));
  const summary: WithdrawSummary = {
    wallet: input.wallet,
    recipient: input.recipient,
    mint: input.mint,
    amount: input.amount,
    decimals: meta.decimals,
    isNativeSol: meta.isNativeSol,
    createRecipientAta: meta.createRecipientAta,
    estimatedFeeLamports,
    recipientRentLamports: meta.recipientRentLamports,
  };
  deps.tickets.put(
    {
      ticketId,
      state: "built",
      wallet: input.wallet,
      recipient: input.recipient,
      mint: input.mint,
      amount: input.amount,
      message: built.message,
      unsignedWire: built.unsignedWire,
      expected: built.expected,
      summary,
      lastValidBlockHeight: meta.lastValidBlockHeight,
      createdAt: meta.now,
      expiresAt,
      signature: null,
      signedWire: null,
    },
    meta.now,
  );
  return {
    ticketId,
    messageBase64: encodeBase64(built.message),
    transactionBase64: encodeBase64(built.unsignedWire),
    expiresAt,
    lastValidBlockHeight: meta.lastValidBlockHeight,
    summary,
  };
}

export async function buildWithdrawTicket(
  deps: WithdrawBuildDeps,
  input: WithdrawBuildInput,
  now: UnixMs,
): Promise<WithdrawBuildResult> {
  const walletAddr = input.wallet as string as Address;
  const recipientAddr = input.recipient as string as Address;
  const blockhashPromise = deps.rpc.getLatestBlockhash();

  if (input.mint === WSOL_MINT) {
    const [accounts, bh] = await Promise.all([
      deps.rpc.getMultipleAccounts([walletAddr, recipientAddr]),
      blockhashPromise,
    ]);
    if (accounts.length !== 2)
      throw new ApiError("upstream_unavailable", "Unexpected RPC response");
    const senderAcc = accounts[0] ?? null;
    const recipientAcc = accounts[1] ?? null;
    const built = await buildWithdrawTx({
      wallet: walletAddr,
      recipient: recipientAddr,
      mint: input.mint,
      amount: input.amount,
      blockhash: bh.blockhash,
      token: null,
      senderLamports: senderAcc?.lamports ?? lamports(0n),
      ...(input.allowDrainToZero !== undefined ? { allowDrainToZero: input.allowDrainToZero } : {}),
    });
    const policy = await checkTransferPolicy(built.message, built.expected);
    const sim = await deps.rpc.simulateTransaction(built.unsignedWire, built.writable);
    verifyTransferSimulation(sim, built.expected, {
      requested: built.writable,
      preState: new Map<Address, AccountInfo | null>([
        [walletAddr, senderAcc],
        [recipientAddr, recipientAcc],
      ]),
      ...(input.allowDrainToZero !== undefined ? { allowDrainToZero: input.allowDrainToZero } : {}),
    });
    return storeTicket(deps, input, built, policy.fee, {
      decimals: SOL_DECIMALS,
      isNativeSol: true,
      createRecipientAta: false,
      recipientRentLamports: lamports(0n),
      lastValidBlockHeight: bh.lastValidBlockHeight,
      now,
    });
  }

  const [prepared, bh] = await Promise.all([
    prepareTokenWithdraw({
      rpc: deps.rpc,
      wallet: walletAddr,
      recipient: recipientAddr,
      mint: input.mint,
      amount: input.amount,
    }),
    blockhashPromise,
  ]);
  const built = await buildWithdrawTx({
    wallet: walletAddr,
    recipient: recipientAddr,
    mint: input.mint,
    amount: input.amount,
    blockhash: bh.blockhash,
    token: prepared.token,
    senderLamports: prepared.senderLamports,
  });
  const policy = await checkTransferPolicy(built.message, built.expected);
  const sim = await deps.rpc.simulateTransaction(built.unsignedWire, built.writable);
  verifyTransferSimulation(sim, built.expected, {
    requested: built.writable,
    preState: prepared.preState,
  });
  return storeTicket(deps, input, built, policy.fee, {
    decimals: prepared.token.decimals,
    isNativeSol: false,
    createRecipientAta: prepared.token.createRecipientAta,
    recipientRentLamports: prepared.recipientRentLamports,
    lastValidBlockHeight: bh.lastValidBlockHeight,
    now,
  });
}

export async function submitWithdrawTicket(
  deps: WithdrawSubmitDeps,
  input: WithdrawSubmitInput,
  now: UnixMs,
): Promise<WithdrawSubmitResult> {
  const ticket = deps.tickets.get(input.ticketId);
  if (ticket === null) {
    throw new ApiError("not_found", "Withdraw ticket not found", { reason: "ticket_not_found" });
  }
  if (ticket.state !== "built") {
    throw new ApiError("order_state", "Withdraw ticket already used", {
      reason: "ticket_already_used",
    });
  }
  if (now >= ticket.expiresAt) {
    throw new ApiError("order_expired", "Withdraw ticket expired", { reason: "ticket_expired" });
  }
  const signedBytes = decodeBase64(input.signedTransaction);
  if (signedBytes === null) {
    throw new ApiError("bad_request", "Invalid base64 transaction", { reason: "invalid_base64" });
  }
  const sigBytes = await verifyExactBytes(
    signedBytes,
    ticket.message,
    ticket.wallet as string as Address,
  );
  const ownWire = signedTransaction(sigBytes, ticket.message);
  const claimed = deps.tickets.claim(input.ticketId, now, base58Encode(sigBytes), ownWire);
  if (!claimed.ok) {
    if (claimed.reason === "not_found") {
      throw new ApiError("not_found", "Withdraw ticket not found", { reason: "ticket_not_found" });
    }
    if (claimed.reason === "expired") {
      throw new ApiError("order_expired", "Withdraw ticket expired", { reason: "ticket_expired" });
    }
    throw new ApiError("order_state", "Withdraw ticket already used", {
      reason: "ticket_already_used",
    });
  }
  const result = await broadcast({ rpc: deps.rpc, sender: deps.sender }, ownWire);
  if (!result.accepted) {
    deps.tickets.mark(input.ticketId, "failed");
    throw new ApiError("upstream_unavailable", "Withdraw submission failed", {
      reason: "send_failed",
    });
  }
  deps.tickets.mark(input.ticketId, "submitted");
  return { signature: result.signature, status: "submitted" };
}
