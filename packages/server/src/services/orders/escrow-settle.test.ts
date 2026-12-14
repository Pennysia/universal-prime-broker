import { lamports, raw, unixMs } from "@upb/core/model/amount";
import type { OrderSettlement } from "@upb/core/model/order";
import { addr } from "@upb/solana/balance/test-helpers";
import type { AccountInfo, Address, ParsedTx, SignatureInfo } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { StoredOrder } from "../../apis";
import { landedSwap } from "./receipt";
import { createSettler } from "./settler";
import { createMemoryOrderStore } from "./store";
import { verifyAndClaim } from "./submit/verify";
import { builtOrder } from "./testing-order";
import { applyEvent } from "./transition";

const ESCROW_PDA = addr(91);
const RESOLVER = addr(92);

function makeClosingTx(
  signature: string,
  taker: Address,
  buyMint: StoredOrder["offer"]["out"]["mint"],
  deliveredRaw: bigint,
): ParsedTx {
  const takerAta = addr(93);
  return {
    signature,
    slot: 360_000_050n,
    blockTime: unixMs(1_700_000_100_000),
    version: 0,
    failed: false,
    feePayer: RESOLVER,
    signers: [RESOLVER],
    balances: {
      accountKeys: [RESOLVER, taker, takerAta, ESCROW_PDA],
      preLamports: [
        lamports(10_000_000n),
        lamports(5_000_000n),
        lamports(2_039_280n),
        lamports(2_500_000n),
      ],
      postLamports: [
        lamports(12_495_000n),
        lamports(5_000_000n),
        lamports(2_039_280n),
        lamports(0n),
      ],
      preTokens: [
        {
          accountIndex: 2,
          mint: buyMint,
          owner: taker,
          programId: null,
          amount: raw(0n),
          decimals: 6,
        },
      ],
      postTokens: [
        {
          accountIndex: 2,
          mint: buyMint,
          owner: taker,
          programId: null,
          amount: raw(deliveredRaw),
          decimals: 6,
        },
      ],
      fee: lamports(5_000n),
    },
    instructions: [],
    inner: [],
    logs: [],
  };
}

async function setupEscrowOrder(auctionOffsetMs = 60_000) {
  const clock = fixedClock(1_700_000_000_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const store = createMemoryOrderStore({ clock });
  const built = await builtOrder(testKeypair(19), clock, { store });
  const settlement: OrderSettlement = {
    kind: "escrow",
    escrowAccount: ESCROW_PDA,
    orderHash: "FusionOrderHash11111111111111111111111111",
    auctionExpiresAt: unixMs(clock.now() + auctionOffsetMs),
  };
  store.update(built.order.id, (o) => ({ ...o, settlement }));
  const claim = await verifyAndClaim({ store, clock }, built.order.id, built.signed);
  if (claim.kind !== "claimed") throw new Error("expected claim");
  const submitted = store.update(claim.order.id, (o) =>
    applyEvent(o, { kind: "sent" }, clock.now()),
  );
  if (submitted === null || submitted.signature === null) throw new Error("missing order");

  const state = {
    createConfirmed: false,
    escrowOpen: true,
    escrowSigs: [] as SignatureInfo[],
    txBySig: new Map<string, ParsedTx>(),
  };
  const openAccount: AccountInfo = {
    address: ESCROW_PDA,
    lamports: lamports(2_500_000n),
    owner: addr(50),
    data: new Uint8Array(64),
    executable: false,
    space: 64n,
  };
  const landed: StoredOrder[] = [];
  const settler = createSettler({
    store,
    rpc: {
      getSignatureStatuses: async (sigs) =>
        sigs.map(() =>
          state.createConfirmed
            ? {
                slot: 100n,
                confirmations: null,
                failed: false,
                err: null,
                confirmationStatus: "confirmed",
              }
            : null,
        ),
      getBlockHeight: async () => submitted.lastValidBlockHeight - 10n,
      sendTransaction: async () => submitted.signature ?? "",
      getMultipleAccounts: async (addrs) =>
        addrs.map(() => (state.escrowOpen ? openAccount : null)),
      getSignaturesForAddress: async () => state.escrowSigs,
      getTransactions: async (sigs) => sigs.map((s) => state.txBySig.get(s) ?? null),
    },
    sender: null,
    programAt: () => () => null,
    clock,
    timers,
    log,
    onLanded: (o) => landed.push(o),
  });

  return { clock, store, settler, order: submitted, state, landed };
}

describe("async escrow settlement", () => {
  it("tracks create confirmation → awaiting_fill → expired_in_escrow → resolver fill → landed + receipt", async () => {
    const { clock, store, settler, order, state, landed } = await setupEscrowOrder(30_000);
    const fillSig =
      "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi22222222222222222222222222222222222222222222";
    const fillTx = makeClosingTx(
      fillSig,
      order.taker as string as Address,
      order.terms.minOut.mint,
      order.terms.minOut.raw + 500n,
    );

    // 1. Tx #1 (escrow create) confirms → remains submitted with phase awaiting_fill (NOT landed yet).
    state.createConfirmed = true;
    await settler.tick();
    const afterCreate = store.get(order.id);
    expect(afterCreate?.state).toBe("submitted");
    expect(afterCreate?.settlement?.phase).toBe("awaiting_fill");
    expect(landed).toHaveLength(0);

    // 2. While auction is active and escrow PDA exists, stays awaiting_fill.
    clock.advance(5_000);
    await settler.tick();
    expect(store.get(order.id)?.settlement?.phase).toBe("awaiting_fill");

    // 3. Past auction deadline with escrow still open → phase expired_in_escrow (funds safe on-chain).
    clock.advance(30_000);
    await settler.tick();
    expect(store.get(order.id)?.state).toBe("submitted");
    expect(store.get(order.id)?.settlement?.phase).toBe("expired_in_escrow");

    // 4. Resolver closes escrow and delivers >= minOut → transitions to landed and calls onLanded.
    state.escrowOpen = false;
    state.escrowSigs = [
      { signature: fillSig, slot: 360_000_050n, blockTime: unixMs(clock.now()), failed: false },
      {
        signature: order.signature ?? "",
        slot: 100n,
        blockTime: unixMs(order.createdAt),
        failed: false,
      },
    ];
    state.txBySig.set(fillSig, fillTx);
    await settler.tick();

    const final = store.get(order.id);
    expect(final?.state).toBe("landed");
    expect(final?.settlement?.phase).toBe("filled");
    expect(final?.settlement?.fillSignature).toBe(fillSig);
    expect(landed).toHaveLength(1);

    // 5. Receipt parser reads the fill tx cleanly using the order's sell leg + delivered buy leg.
    if (final === null) throw new Error("missing final order");
    const parsed = landedSwap(fillTx, final);
    expect(typeof parsed).toBe("object");
    if (typeof parsed !== "string") {
      expect(parsed.signature).toBe(fillSig);
      expect(parsed.sell.raw).toBe(order.terms.sell.raw);
      expect(parsed.buy.raw).toBe(order.terms.minOut.raw + 500n);
    }
  });

  it("marks escrow orders failed{escrow_cancelled} when the escrow closes without delivering buyMint", async () => {
    const { store, settler, order, state, landed } = await setupEscrowOrder();
    const cancelSig =
      "5vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi33333333333333333333333333333333333333333333";
    const cancelTx = makeClosingTx(
      cancelSig,
      order.taker as string as Address,
      order.terms.minOut.mint,
      0n, // no buy tokens delivered (refund/cancel)
    );

    state.createConfirmed = true;
    await settler.tick();
    expect(store.get(order.id)?.settlement?.phase).toBe("awaiting_fill");

    state.escrowOpen = false;
    state.escrowSigs = [
      { signature: cancelSig, slot: 360_000_055n, blockTime: null, failed: false },
      { signature: order.signature ?? "", slot: 100n, blockTime: null, failed: false },
    ];
    state.txBySig.set(cancelSig, cancelTx);
    await settler.tick();

    const final = store.get(order.id);
    expect(final?.state).toBe("failed");
    expect(final?.failure).toBe("escrow_cancelled");
    expect(final?.settlement?.phase).toBe("cancelled");
    expect(final?.settlement?.fillSignature).toBe(cancelSig);
    expect(landed).toHaveLength(0);
  });
});
