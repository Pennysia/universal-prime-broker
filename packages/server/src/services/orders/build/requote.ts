/**
 * The re-quote at build (design 3.5): the offer's provider builds again from the endpoint we
 * execute, for this taker, and hands back exactly one swap instruction. The user signs the
 * floor they reviewed, never a lower one: when the rebuilt provider minimum is below that
 * floor (the price moved), the offer is `offer_unavailable` and the web re-quotes. There is
 * no fall-through to another provider: a build is for the offer the user chose.
 *
 * A failed build maps to one catalogue code: an upstream that is slow, paced or down is
 * `upstream_unavailable` (retry later); no route, a refused route (e.g. a Jupiter
 * shared-accounts route, which the allowlist refuses) or an answer we cannot read is
 * `offer_unavailable` (re-quote). Provider text never reaches the client.
 */
import type { Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { ProviderStatus } from "@upb/core/model/offer";
import type { SwapParts } from "@upb/solana/types";
import type { Provider, ProviderContext, ProviderRegistry } from "@upb/sources/types";
import type { QuotedOffer } from "../../../apis";

export interface Requoted {
  provider: Provider;
  parts: SwapParts;
}

const RETRY_LATER: ReadonlySet<ProviderStatus> = new Set([
  "rate_limited",
  "paced",
  "timeout",
  "unavailable",
]);

function unavailable(reason: string, detail: Record<string, string> = {}): ApiError {
  return new ApiError("offer_unavailable", "The offer is no longer available", {
    ...detail,
    reason,
  });
}

/** The error for a provider build that did not succeed. */
export function buildFailure(provider: Provider["id"], status: ProviderStatus): ApiError {
  if (RETRY_LATER.has(status)) {
    return new ApiError("upstream_unavailable", "The provider is unavailable", {
      provider,
      reason: status,
    });
  }
  return unavailable(status, { provider });
}

export async function requote(
  providers: Pick<ProviderRegistry, "get">,
  quoted: QuotedOffer,
  taker: Wallet,
  ctx: ProviderContext,
): Promise<Requoted> {
  const { offer } = quoted;
  const provider = providers.get(offer.provider);
  if (provider === null) throw unavailable("provider_off", { provider: offer.provider });
  // A quote made for one wallet is not built for another.
  if (quoted.request.taker !== null && quoted.request.taker !== taker) {
    throw unavailable("taker_changed");
  }
  const result = await provider.build(quoted.providerQuote, taker, ctx);
  if (!result.ok) throw buildFailure(provider.id, result.status);
  const { parts } = result;
  const floor = offer.floor.raw;
  if (parts.providerMin < floor) {
    throw unavailable("provider_min_below_floor", {
      provider: provider.id,
      providerMin: parts.providerMin.toString(),
      floor: floor.toString(),
    });
  }
  if (parts.quotedOut < parts.providerMin) {
    throw unavailable("invalid_response", { provider: provider.id });
  }
  return { provider, parts };
}
