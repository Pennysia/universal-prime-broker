/**
 * The one builder of a fill row. A receipt for an order and that order's report row are the
 * same function on the same inputs, so they cannot disagree. The reference guards of decision
 * 0006 run here for the same reason: a guarded row keeps its reference but has no cost.
 */
import { rawToUsd } from "./bps";
import { type DecimalsLookup, netOut, SOL_DECIMALS, SOL_MINT } from "./fees";
import type { Price, UnixMs, Wallet } from "./model/amount";
import type { FeeLine, PriceLookup } from "./model/fees";
import type { Observed } from "./model/observed";
import type { FillReference, FillRow, FillStages, TokenLeg, UnpricedReason } from "./model/report";
import { fillCost, guardReason, isGuardReason, NO_COST } from "./report-math";

/** A swap read from a landed transaction (signer only, deltas by account). */
export interface ParsedSwap {
  signature: string;
  slot: bigint;
  blockTime: UnixMs;
  wallet: Wallet;
  sell: TokenLeg;
  /** `raw` is what the swap delivered (deliveredBySwap of the landed transaction). */
  buy: TokenLeg;
  venue: { programs: string[]; label: string };
  /** From the landed transaction: base + priority if the wallet paid, tips, third party, rent. */
  fees: FeeLine[];
  anomalous: boolean;
}

/** priceFill's answer (the CoinGecko PriceFillResult fits). */
export interface PricedFill {
  reference: FillReference | null;
  unpricedReason: UnpricedReason | null;
  ownTradeInWindow?: boolean;
}

/** The stages only an order made through us has; landed always comes from the chain. */
export type OrderStages = Omit<FillStages, "landed">;

const NO_PRICES: PriceLookup = () => null;

/** The reference's own prices first (buy per sell, buy in USD), then `extra`. */
function lookupFor(reference: FillReference | null, extra: PriceLookup): PriceLookup {
  const own: Observed<Price>[] = [];
  if (reference !== null) own.push(reference.price);
  if (reference?.buyUsd) own.push(reference.buyUsd);
  return (base, quote) =>
    own.find((o) => o.value.base === base && o.value.quote === quote) ?? extra(base, quote);
}

function checkStages(stages: OrderStages, landed: bigint): void {
  const { builtMin, simulated } = stages;
  if (builtMin !== null && simulated !== null && builtMin > simulated) {
    throw new RangeError("fill row: the signed minimum is above the simulated delivery");
  }
  if (builtMin !== null && landed < builtMin) {
    throw new RangeError("fill row: landed below the signed minimum is a failure, not a fill");
  }
}

/**
 * Builds the row for one swap: every ladder stage gross in buy units, fees apart, landedNet
 * via the one netOut (fees converted at the fill's own time), and the cost against the
 * reference. `extraPrices` supplies prices the reference does not carry (e.g. SOL in USD when
 * neither leg is SOL); without them a fee that cannot be converted leaves landedNet null.
 */
export function buildFillRow(
  swap: ParsedSwap,
  priced: PricedFill,
  stages: OrderStages | null,
  extraPrices: PriceLookup = NO_PRICES,
): FillRow {
  if (stages !== null) checkStages(stages, swap.buy.raw);
  const { reference } = priced;
  const decimals: DecimalsLookup = (m) =>
    m === swap.buy.mint
      ? swap.buy.decimals
      : m === swap.sell.mint
        ? swap.sell.decimals
        : m === SOL_MINT
          ? SOL_DECIMALS
          : null;
  const net = netOut(
    { mint: swap.buy.mint, raw: swap.buy.raw },
    swap.fees,
    lookupFor(reference, extraPrices),
    swap.blockTime,
    decimals,
  );
  const buyUsd = reference?.buyUsd ?? null;
  const feesUsd =
    net.fees === null || buyUsd === null
      ? null
      : rawToUsd({ mint: swap.buy.mint, raw: net.fees }, swap.buy.decimals, buyUsd.value, "ceil");
  const thin = reference !== null && reference.bandCentiBps === null;
  const math = fillCost(swap.sell, swap.buy, reference);
  // Decision 0006: a reference that cannot support a number keeps the row, not its cost. The
  // guards run before thin_pool, so a thin row shows its cost only when they all pass.
  const reason =
    priced.unpricedReason ??
    guardReason(reference, math, swap.buy) ??
    (thin ? ("thin_pool" as const) : null);
  const flags: FillRow["flags"] = [];
  if (swap.anomalous) flags.push("anomalous");
  if (priced.ownTradeInWindow === true) flags.push("own_trade_in_window");
  return {
    signature: swap.signature,
    slot: swap.slot,
    blockTime: swap.blockTime,
    wallet: swap.wallet,
    via: stages === null ? "external" : "upb",
    sell: swap.sell,
    buy: swap.buy,
    venue: swap.venue,
    stages: {
      quoteMarket: stages?.quoteMarket ?? null,
      quoted: stages?.quoted ?? null,
      builtMin: stages?.builtMin ?? null,
      simulated: stages?.simulated ?? null,
      landed: swap.buy.raw,
    },
    fees: swap.fees,
    landedNet: net.net,
    reference,
    unpricedReason: reason,
    cost: { ...(isGuardReason(reason) ? NO_COST : math), feesUsd },
    flags,
  };
}
