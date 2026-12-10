/**
 * The trade button's state (design 6.3): one pure function decides its label, whether it is
 * enabled, why not, and what a click does. The click handler asserts the same function on the
 * state at the moment of the click, so a button can never do something its label did not say.
 */
import type { AnyErrorCode } from "@upb/core/contract/errors";
import type { FundsCheck } from "@upb/core/funds";
import { needsRiskTick } from "@upb/core/market";
import type { CentiBps } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import { errorCopy } from "../ui/errors";

/** Re-quote instead of building when the offer has less than this left. */
export const MIN_OFFER_LEFT_MS = 3_000;

/**
 * "requote_swap": the button says Swap, but the offer has under 3 s left, so the click re-quotes
 * and the order starts on the new book if the button still allows it then.
 */
export type CtaAction = "connect" | "swap" | "requote" | "requote_swap" | "none";

export interface CtaState {
  label: string;
  enabled: boolean;
  /** Why it is disabled (or what a re-quote is for); null when there is nothing to say. */
  reason: string | null;
  action: CtaAction;
}

/**
 * The risk the person accepted for one offer of one quote key: up to `cost`, or, when the market
 * price was unknown (null), only while it stays unknown. New inputs (a new key) need a new tick.
 */
export interface RiskTick {
  offerId: string;
  quoteKey: string;
  costCentiBps: CentiBps | null;
}

export interface CtaInput {
  /** meta.capabilities.orders; null while meta loads. */
  ordersAvailable: boolean | null;
  connected: boolean;
  connecting: boolean;
  hasTokens: boolean;
  /** The typed amount: empty, unusable (with why), or usable. */
  amount: { kind: "empty" } | { kind: "invalid"; why: string } | { kind: "ok" };
  loading: boolean;
  /** The current key's last error, when there is no book for it. */
  error: AnyErrorCode | null;
  offer: Offer | null;
  /** The quote key the offer answers. */
  quoteKey: string | null;
  /** Funds needed vs held; null when the balances are not known (the server still checks). */
  funds: FundsCheck | null;
  tick: RiskTick | null;
  /** An order is running for this screen. */
  ordering: boolean;
  now: number;
}

/**
 * True when the tick covers this offer, for this key, at its current cost. A tick given for an
 * unknown price never covers a price that has since become known: that needs a new tick.
 */
export function riskAccepted(
  tick: RiskTick | null,
  offer: Offer,
  quoteKey: string | null,
): boolean {
  if (tick === null || tick.offerId !== offer.id || tick.quoteKey !== quoteKey) return false;
  const cost = offer.vsMarket.costCentiBps;
  const known = offer.vsMarket.gateKnown && cost !== null;
  if (tick.costCentiBps === null) return !known;
  return known && cost <= tick.costCentiBps;
}

/** The tick a person gives for an offer of a key: its cost when known and usable, else unknown. */
export function tickFor(offer: Offer, quoteKey: string): RiskTick {
  return {
    offerId: offer.id,
    quoteKey,
    costCentiBps: offer.vsMarket.gateKnown ? offer.vsMarket.costCentiBps : null,
  };
}

const off = (label: string, reason: string | null = null): CtaState => ({
  label,
  enabled: false,
  reason,
  action: "none",
});

export function ctaState(input: CtaInput): CtaState {
  if (input.ordering) return off("Swapping…");
  if (!input.hasTokens) return off("Select tokens");
  if (input.amount.kind === "empty") return off("Enter amount");
  if (input.amount.kind === "invalid") return off("Invalid amount", input.amount.why);
  if (!input.connected) {
    return input.connecting
      ? off("Connecting…")
      : { label: "Connect", enabled: true, reason: null, action: "connect" };
  }
  if (input.ordersAvailable === null) return off("Swap", "Loading");
  if (!input.ordersAvailable) return off("Swap", "Swaps are off on this server");
  const { offer } = input;
  if (offer === null) {
    if (input.loading) return off("Quoting…");
    if (input.error !== null) {
      const copy = errorCopy(input.error, "read");
      return copy.retryable
        ? { label: "Retry", enabled: true, reason: copy.line, action: "requote" }
        : off("No offers", copy.line);
    }
    return off("No offers");
  }
  if (input.funds !== null && !input.funds.ok) {
    return off(input.funds.reason === "insufficient_sol" ? "Not enough SOL" : "Not enough funds");
  }
  if (needsRiskTick(offer.vsMarket) && !riskAccepted(input.tick, offer, input.quoteKey)) {
    return off("Swap", "Accept the price risk first");
  }
  // Never build from an offer about to expire: re-quote first, then build from the new one.
  const action = offer.expiresAt - input.now < MIN_OFFER_LEFT_MS ? "requote_swap" : "swap";
  return { label: "Swap", enabled: true, reason: null, action };
}

/**
 * Whether the inline wallet picker the Connect click opened stays open: it closes for good once
 * a wallet connects, so a later disconnect does not bring it back unasked.
 */
export function pickerOpen(opened: boolean, connected: boolean): boolean {
  return opened && !connected;
}

/** The click's check: the button must still say what the click does. */
export function assertCta(state: CtaState, action: CtaAction): void {
  if (!state.enabled || state.action !== action) {
    throw new Error(`cta: ${action} clicked while the button says ${state.label}`);
  }
}
