/**
 * What an order needs from the wallet (design 6.3), computed by core's checkFunds in bigint: the
 * sell amount, every SOL fee line, the ACTUAL rent of each account the order may open (from
 * meta, read from chain; never a constant) and the 0.01 SOL reserve. The output account may
 * already exist, so the SOL figure is an upper bound. With balances, the same call is the check.
 */
import type { MetaView } from "@upb/core/contract/meta";
import { accountRent, SOL_MINT, TIP_MAX_LAMPORTS, tipFee } from "@upb/core/fees";
import { checkFunds, type FundsCheck } from "@upb/core/funds";
import { type Lamports, type Raw, type TokenInfo, U64_MAX } from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import type { Offer } from "@upb/core/model/offer";

export type Rent = MetaView["rent"];

export interface Balances {
  solLamports: Lamports;
  /** The sell token's balance; null when the wallet holds no account for it. */
  sellToken: Raw | null;
}

export type FundsNeed =
  | { known: true; sol: bigint; token: bigint; lines: FeeLine[] }
  | { known: false; why: string };

/**
 * The rent lines for the accounts this order may open that the offer's fees do not already
 * carry: the output ATA (the server's quote fees include its rent line when buying a token, so
 * it is never counted twice), and wSOL for SOL legs.
 */
export function rentLines(offer: Offer, buy: TokenInfo, rent: Rent): FeeLine[] | null {
  const lines: FeeLine[] = [];
  const outputRentQuoted = offer.fees.some((fee) => fee.kind === "account_rent");
  if (offer.out.mint !== SOL_MINT && !outputRentQuoted) {
    const output = rent[buy.program];
    if (output === null) return null;
    lines.push(accountRent(output, true, "wallet", "estimated"));
  }
  if (offer.sell.mint === SOL_MINT || offer.out.mint === SOL_MINT) {
    const wsol = rent["spl-token"];
    if (wsol === null) return null;
    lines.push(accountRent(wsol, true, "wallet", "estimated"));
  }
  return lines;
}

/** Every line the wallet may pay up front for this order. */
export function orderLines(offer: Offer, buy: TokenInfo, meta: MetaView): FeeLine[] | null {
  const rent = rentLines(offer, buy, meta.rent);
  if (rent === null) return null;
  const lines = [...offer.fees, ...rent];
  if (meta.capabilities.sender && !offer.fees.some((fee) => fee.kind === "tip")) {
    lines.push(tipFee(TIP_MAX_LAMPORTS, "sender", "estimated"));
  }
  return lines;
}

/** What the order needs: SOL (fees, rent, reserve, and the amount when selling SOL) and token. */
export function fundsNeeded(offer: Offer, buy: TokenInfo, meta: MetaView | null): FundsNeed {
  if (meta === null) return { known: false, why: "Waiting for the server" };
  const lines = orderLines(offer, buy, meta);
  if (lines === null) return { known: false, why: "Account rent not read yet" };
  const all = checkFunds({
    sell: offer.sell,
    solLamports: U64_MAX as Lamports,
    sellTokenBalance: U64_MAX as Raw,
    fees: lines,
  });
  if (!all.ok) return { known: false, why: "Amount too large" };
  return { known: true, sol: all.solNeeded, token: all.tokenNeeded, lines };
}

/** The check against real balances; null when they are not known. */
export function fundsCheck(
  offer: Offer,
  buy: TokenInfo,
  meta: MetaView | null,
  balances: Balances | null,
): FundsCheck | null {
  if (balances === null || meta === null) return null;
  const lines = orderLines(offer, buy, meta);
  if (lines === null) return null;
  return checkFunds({
    sell: offer.sell,
    solLamports: balances.solLamports,
    sellTokenBalance: balances.sellToken,
    fees: lines,
  });
}
