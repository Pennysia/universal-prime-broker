/**
 * Test-only: a real built order (imported only from *.test.ts). It runs the build pipeline and
 * ticket issuance against the fake chain for the caller's test keypair, so submit, settle and
 * receipt tests start from the exact bytes a wallet would sign. The keypair comes from the
 * test (non-test files may not import @upb/testkit) and is never funded.
 */
import { type UnixMs, unixMs, type Wallet } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { Leg } from "@upb/solana/tx/compose";
import type { OrderStore, StoredOrder } from "../../apis";
import { prepare } from "./build/pipeline";
import { issueTicket } from "./build/ticket";
import { type ContextBook, createContextBook } from "./context";
import { createMemoryOrderStore } from "./store";
import { verifyAndClaim } from "./submit/verify";
import { AMOUNT, FLOOR, quotedOffer, ROUTER_RULE, routerParts, SOL_LEG, USDC_LEG } from "./testing";
import { type FakeChain, fakeChain } from "./testing-chain";
import { asAddress, landedTxOf } from "./testing-world";
import { applyEvent } from "./transition";

export interface Signer {
  wallet: Wallet;
  sign(message: Uint8Array): Uint8Array;
}

export interface TestClock extends Clock {
  advance(ms: number): UnixMs;
}

export interface Built {
  order: StoredOrder;
  chain: FakeChain;
  store: OrderStore;
  contexts: ContextBook;
  /** The wire a wallet returns: [1, its signature over the stored message, the message]. */
  signed: Uint8Array;
  signature: Uint8Array;
}

/** [1, signature, message]: what an honest wallet returns for a ticket. */
export function signWire(signer: Signer, message: Uint8Array): Uint8Array {
  const signature = signer.sign(message);
  const wire = new Uint8Array(1 + 64 + message.length);
  wire[0] = 1;
  wire.set(signature, 1);
  wire.set(message, 65);
  return wire;
}

export async function builtOrder(
  signer: Signer,
  clock: TestClock,
  options: { sell?: Leg; buy?: Leg; senderOn?: boolean; store?: OrderStore } = {},
): Promise<Built> {
  const sell = options.sell ?? SOL_LEG;
  const buy = options.buy ?? USDC_LEG;
  const chain = await fakeChain({ wallet: asAddress(signer.wallet), sell, buy, amount: AMOUNT });
  const parts = await routerParts(signer.wallet, sell, buy);
  const random = (n: number) => new Uint8Array(n).fill(clock.now() % 251);
  const prepared = await prepare(
    {
      rpc: chain,
      clock,
      random,
      senderOn: options.senderOn ?? true,
      rent: (size) => chain.getMinimumBalanceForRentExemption(size),
    },
    { taker: signer.wallet, sell, buy, amount: AMOUNT, floor: FLOOR, parts, rules: [ROUTER_RULE] },
  );
  const store = options.store ?? createMemoryOrderStore({ clock });
  const contexts = createContextBook({ clock });
  const quoted = quotedOffer(unixMs(clock.now()));
  const offer = {
    ...quoted,
    offer: {
      ...quoted.offer,
      sell: { mint: sell.mint, raw: AMOUNT },
      out: { mint: buy.mint, raw: quoted.offer.out.raw },
    },
  };
  const { order } = issueTicket(
    { store, contexts, clock, random },
    { prepared, quoted: offer, parts, taker: signer.wallet },
  );
  // Build reads are done: later tests count only what submit and the settler do.
  chain.calls.length = 0;
  const signed = signWire(signer, order.message);
  return { order, chain, store, contexts, signed, signature: signed.slice(1, 65) };
}

/**
 * A built order taken through claim, send and confirmation, with the landed transaction the
 * fake chain returns for it (the honest post world, or `edit` applied to it).
 */
export async function landedOrder(
  signer: Signer,
  clock: TestClock,
  edit?: (post: ReturnType<FakeChain["postFor"]>, built: Built) => void,
  pair: { sell?: Leg; buy?: Leg } = {},
): Promise<Built> {
  const built = await builtOrder(signer, clock, pair);
  const claim = await verifyAndClaim({ store: built.store, clock }, built.order.id, built.signed);
  if (claim.kind !== "claimed") throw new Error("expected a claim");
  const context = built.contexts.get(built.order.id);
  if (context === null || claim.order.signature === null) throw new Error("no context");
  for (const kind of ["sent", "confirmed"] as const) {
    built.store.update(built.order.id, (o) => applyEvent(o, { kind }, clock.now()));
  }
  const post = built.chain.postFor(claim.wire);
  edit?.(post, built);
  built.chain.landed.set(
    claim.order.signature,
    landedTxOf({
      pre: built.chain.pre,
      post,
      wire: claim.wire,
      instructions: context.instructions,
      signature: claim.order.signature,
      blockTime: unixMs(clock.now() - 1_000),
    }),
  );
  const order = built.store.get(built.order.id);
  if (order === null) throw new Error("lost");
  return { ...built, order };
}
