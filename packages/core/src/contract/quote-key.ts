/**
 * The one key for a quote request, shared by the web's quote store and the server's quote
 * cache. Every field is already canonical (base58 mints, canonical decimal amount, integer
 * bps), and none can contain the separator, so equal requests give equal keys and any change
 * gives a new one.
 */
import type { QuoteRequest } from "../model/offer";

const VERSION = "q1";

export function quoteKey(request: QuoteRequest): string {
  return [
    VERSION,
    request.sell,
    request.buy,
    request.amount.toString(),
    request.slippageBps.toString(),
    request.taker ?? "-",
  ].join("|");
}
