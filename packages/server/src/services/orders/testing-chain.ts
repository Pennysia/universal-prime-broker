/**
 * A test-only fake chain behind the Rpc interface (imported only from *.test.ts). It answers
 * from a world (see testing-world.ts), records every call, and simulates our composed
 * transactions honestly unless the test replaces `simulate`. Sends are recorded byte for byte;
 * statuses come from what the test sets. Nothing here touches a network.
 */
import { type Lamports, lamports, type Raw, type UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { firstSignature } from "@upb/solana/rpc/send";
import type { Leg } from "@upb/solana/tx/compose";
import { orderAccounts } from "@upb/solana/tx/compose";
import { BLOCKHASH } from "@upb/solana/tx/testing";
import type {
  Address,
  Blockhash,
  ParsedTx,
  Rpc,
  SignatureInfo,
  SignatureStatus,
  SimResult,
} from "@upb/solana/types";
import {
  chargesOf,
  DELIVERED,
  decodeWire,
  honestPost,
  instructionsOfWire,
  landedTxOf,
  preWorld,
  simResultOf,
  type World,
} from "./testing-world";

export const LAST_VALID_BLOCK_HEIGHT = 300_000_150n;

export interface ChainCall {
  method: string;
  args: unknown[];
}

export interface ChainOrder {
  wallet: Address;
  sell: Leg;
  buy: Leg;
  amount: Raw;
  /** What the router swap delivers; DELIVERED by default. */
  delivered?: bigint;
}

export interface FakeChain extends Rpc {
  calls: ChainCall[];
  /** Every wire sent through sendTransaction, in order. */
  sent: Uint8Array[];
  pre: World;
  /** Replaces the honest simulation (the default is the honest post world). */
  simulate: (wire: Uint8Array, accounts: readonly Address[]) => SimResult;
  /** Builds the honest post world for a wire (used by simulate and landed transactions). */
  postFor(wire: Uint8Array): World;
  statuses: Map<string, SignatureStatus | null>;
  height: bigint;
  feeSamples: bigint[];
  /** Landed transactions getTransactions answers, by signature. */
  landed: Map<string, ParsedTx>;
  /** The taker's signatures getSignaturesForAddress answers, newest first (default none). */
  history: SignatureInfo[];
  count(method: string): number;
  /** Confirms a sent wire: its status and the landed transaction from the honest post world. */
  land(wire: Uint8Array, blockTime: UnixMs): string;
}

const RENT: Record<number, Lamports> = { 165: lamports(2_039_280n), 170: lamports(2_074_080n) };

/** A fake chain for one order's taker and pair, starting from the default pre world. */
export async function fakeChain(order: ChainOrder): Promise<FakeChain> {
  const accounts = await orderAccounts(order.wallet, order.sell, order.buy);
  const pre = preWorld(accounts, order.amount);
  const calls: ChainCall[] = [];
  const record = (method: string, ...args: unknown[]) => {
    calls.push({ method, args });
  };
  const postFor = (wire: Uint8Array) =>
    honestPost(
      pre,
      accounts,
      order.amount,
      chargesOf(decodeWire(wire)),
      order.delivered ?? DELIVERED,
    );
  const chain: FakeChain = {
    calls,
    sent: [],
    pre,
    postFor,
    simulate: (wire, requested) => simResultOf(pre, postFor(wire), wire, requested),
    statuses: new Map(),
    height: LAST_VALID_BLOCK_HEIGHT - 100n,
    feeSamples: [10_000n, 20_000n, 30_000n],
    landed: new Map(),
    history: [],
    count: (method) => calls.filter((c) => c.method === method).length,
    land(wire, blockTime) {
      const signature = firstSignature(wire);
      chain.statuses.set(signature, {
        slot: 360_000_000n,
        confirmations: null,
        failed: false,
        err: null,
        confirmationStatus: "confirmed",
      });
      const instructions = instructionsOfWire(wire);
      const post = postFor(wire);
      chain.landed.set(
        signature,
        landedTxOf({ pre, post, wire, instructions, signature, blockTime }),
      );
      return signature;
    },

    async getLatestBlockhash(): Promise<Blockhash> {
      record("getLatestBlockhash");
      return {
        blockhash: BLOCKHASH,
        lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT,
        contextSlot: 1n,
      };
    },
    async getBlockHeight() {
      record("getBlockHeight");
      return chain.height;
    },
    async getMultipleAccounts(addresses) {
      record("getMultipleAccounts", [...addresses]);
      return addresses.map((a) => pre.get(a) ?? null);
    },
    async getRecentPrioritizationFees(addresses) {
      record("getRecentPrioritizationFees", [...addresses]);
      return chain.feeSamples.map((microLamportsPerCu, i) => ({
        slot: BigInt(i + 1),
        microLamportsPerCu,
      }));
    },
    async getMinimumBalanceForRentExemption(size) {
      record("getMinimumBalanceForRentExemption", size);
      const rent = RENT[size];
      if (rent === undefined) throw new ApiError("upstream_unavailable", "unexpected size");
      return rent;
    },
    async simulateTransaction(wire, requested) {
      record("simulateTransaction", Uint8Array.from(wire), [...requested]);
      return chain.simulate(wire, requested);
    },
    async sendTransaction(wire) {
      record("sendTransaction", Uint8Array.from(wire));
      chain.sent.push(Uint8Array.from(wire));
      return firstSignature(wire);
    },
    async getSignatureStatuses(signatures) {
      record("getSignatureStatuses", [...signatures]);
      return signatures.map((s) => chain.statuses.get(s) ?? null);
    },
    async getSignaturesForAddress(address, page) {
      record("getSignaturesForAddress", address, { ...page });
      const start =
        page.before === undefined
          ? 0
          : chain.history.findIndex((s) => s.signature === page.before) + 1;
      return chain.history.slice(start, start + page.limit);
    },
    async getTransactions(signatures) {
      record("getTransactions", [...signatures]);
      return signatures.map((s) => chain.landed.get(s) ?? null);
    },
    counters: () => ({ calls: calls.length, rateLimited: 0, errors: 0 }),
  };
  return chain;
}
