/**
 * The last build step (design 3.5): the effects check on the one simulation, the checks list,
 * then the stored order and the ticket. Nothing is stored unless every check passed; a failed
 * check is an error, never a ticket. The ticket carries the exact message bytes with one empty
 * signature slot (the wallet's) and expires 45 s after the blockhash was fetched (H14), well
 * before its last valid block height. The order keeps the stages its receipt and report row
 * show: the market at quote time, the quoted gross out, the signed minimum and the simulated
 * delivery.
 *
 * Expected is the simulated delivery of the exact bytes the wallet signs, never the provider's
 * own claim at rebuild (its `quotedOut`): a provider that overstates its route cannot inflate
 * the figure the order page shows. The effects check has already refused a delivery below the
 * floor, so the minimum never exceeds Expected.
 */
import { crossPrice } from "@upb/core/bps";
import { encodeBase64 } from "@upb/core/contract/transaction";
import { accountRent, baseFee, priorityFee, tipFee } from "@upb/core/fees";
import { type Lamports, lamports, type Price, unixMs, type Wallet } from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import type { Observed } from "@upb/core/model/observed";
import type { ShopReference } from "@upb/core/model/offer";
import { type BuildTicket, type OrderSettlement, TICKET_TTL_MS } from "@upb/core/model/order";
import type { Clock } from "@upb/core/model/runtime";
import { SYSTEM_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { buildChecks } from "@upb/solana/tx/checks";
import { checkEffects, type Effects } from "@upb/solana/tx/effects";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { AccountInfo } from "@upb/solana/types";
import type { OrderStore, QuotedOffer, StoredOrder } from "../../../apis";
import type { RandomFn } from "../../../module";
import type { BuildContext, ContextBook } from "../context";
import { newOrderId } from "../request";
import type { Prepared } from "./pipeline";

export interface IssueDeps {
  store: Pick<OrderStore, "put">;
  contexts: Pick<ContextBook, "put">;
  clock: Clock;
  random: RandomFn;
}

export interface IssueInput {
  prepared: Prepared;
  quoted: QuotedOffer;
  taker: Wallet;
}

export interface Issued {
  ticket: BuildTicket;
  order: StoredOrder;
  effects: Effects;
}

/** The market at quote time as buy per sell, from the two by-mint USD prices; else null. */
export function quoteMarket(reference: ShopReference): Observed<Price> | null {
  const { sell, buy } = reference;
  if (sell === null || buy === null) return null;
  const value = crossPrice(sell.value, buy.value, "floor");
  if (value === null) return null;
  const observedAt =
    sell.observedAt === null || buy.observedAt === null
      ? null
      : unixMs(Math.min(sell.observedAt, buy.observedAt));
  return {
    value,
    source: sell.source,
    observedAt,
    fetchedAt: unixMs(Math.min(sell.fetchedAt, buy.fetchedAt)),
  };
}

/** Rent the wallet pays to open the output account: the minimum less what it already held. */
function openedRent(pre: AccountInfo | null | undefined, rent: Lamports): Lamports | null {
  if (pre != null && (pre.owner !== SYSTEM_PROGRAM || pre.data.length > 0)) return null;
  const held = pre?.lamports ?? 0n;
  return rent > held ? lamports(rent - held) : null;
}

function feeLines(prepared: Prepared, quoted: QuotedOffer): FeeLine[] {
  const { info, composed, preState, outputRent } = prepared;
  const lines: FeeLine[] = [baseFee(1), priorityFee(info.values.priority, "exact")];
  const tip = info.values.tip;
  if (tip !== null) lines.push(tipFee(lamports(tip.lamports), tip.account));
  if (composed.accounts.buy.mint !== WSOL_MINT) {
    const rent = openedRent(preState.get(composed.accounts.output), outputRent);
    if (rent !== null) lines.push(accountRent(rent, true));
  }
  // What the provider itself disclosed (its parser refuses platform fees).
  lines.push(...quoted.providerQuote.fees);
  return lines;
}

export function issueTicket(deps: IssueDeps, input: IssueInput): Issued {
  const { prepared, quoted, taker } = input;
  const { offer } = quoted;
  const { composed, info, sim, settlement: escrow } = prepared;
  const amount = offer.sell.raw;
  const floor = offer.floor.raw;
  const tip = info.values.tip?.lamports ?? 0n;
  const effects = checkEffects(sim, {
    accounts: composed.accounts,
    amount,
    floor,
    tip,
    outputRent: prepared.outputRent,
    instructions: composed.instructions,
    settlement: escrow,
  });
  const checks = buildChecks({
    info,
    effects,
    accounts: composed.accounts,
    amount,
    floor,
    settlement: escrow,
  });
  const buy = composed.accounts.buy.mint;
  let expectedOutRaw = effects.delivered;
  if (escrow !== null) {
    expectedOutRaw = prepared.quotedOut;
    if (expectedOutRaw < floor) expectedOutRaw = floor;
  }
  const terms = {
    sell: offer.sell,
    minOut: { mint: buy, raw: floor },
    expectedOut: { mint: buy, raw: expectedOutRaw },
    fees: feeLines(prepared, quoted),
  };
  const settlement: OrderSettlement | undefined =
    escrow === null
      ? undefined
      : {
          kind: "escrow",
          // Track the funded on-chain escrow ATA (exists while open; closed to null on fill/cancel).
          escrowAccount: escrow.escrowSourceAta,
          orderHash: escrow.orderHash,
          auctionExpiresAt: unixMs(escrow.expirationTimeSec * 1000),
        };
  const now = deps.clock.now();
  const expiresAt = unixMs(prepared.blockhashAt + TICKET_TTL_MS);
  const order: StoredOrder = {
    id: newOrderId(deps.random),
    state: "built",
    taker,
    offer,
    terms,
    checks,
    message: prepared.message,
    lastValidBlockHeight: prepared.blockhash.lastValidBlockHeight,
    createdAt: now,
    expiresAt,
    signature: null,
    signedWire: null,
    submittedAt: null,
    settledAt: null,
    failure: null,
    stages: {
      quoteMarket: quoteMarket(quoted.book.reference),
      quoted: offer.out.raw,
      builtMin: floor,
      simulated: escrow !== null ? null : effects.delivered,
    },
    receipt: null,
    ...(settlement ? { settlement } : {}),
  };
  const context: BuildContext = {
    accounts: composed.accounts,
    amount,
    floor,
    tip,
    outputRent: prepared.outputRent,
    instructions: composed.instructions,
    writable: info.writable,
    limit: info.values.limit,
    programs: composed.instructions.map((ix) => ix.programAddress),
    settlement: escrow,
  };
  deps.store.put(order);
  deps.contexts.put(order.id, context);
  const ticket: BuildTicket = {
    orderId: order.id,
    transaction: encodeBase64(unsignedTransaction(prepared.message)),
    offerId: offer.id,
    provider: offer.provider,
    terms,
    checks,
    expiresAt,
    lastValidBlockHeight: order.lastValidBlockHeight,
    ...(settlement ? { settlement } : {}),
  };
  return { ticket, order, effects };
}
