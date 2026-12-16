/**
 * Quote providers (lead-owned). A provider quotes from the endpoint we execute and, at build,
 * hands back exactly one swap instruction; its raw payloads never leave the server.
 */
import type { Mint, Raw, UnixMs, Wallet } from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import type {
  ProviderId,
  ProviderKind,
  ProviderStatus,
  QuoteRequest,
  RouteHop,
} from "@upb/core/model/offer";
import type { Clock, FetchFn, Logger, ProviderCredential } from "@upb/core/model/runtime";
import type { Address, SwapParts, SwapProgramRule } from "@upb/solana/types";

export interface ProviderContext {
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  /** Aborts on the request deadline or client disconnect. */
  signal: AbortSignal;
  /** On-chain verified token programs for dynamic unreviewed SPL/Token-2022 mints. */
  tokenPrograms?: ReadonlyMap<Mint, Address>;
}

/** One provider's answer, before fees and the market reference are joined in. */
export interface ProviderQuote {
  provider: ProviderId;
  /** Gross out from the endpoint we execute. */
  out: Raw;
  /** The provider's own minimum for our slippage; must be ≥ our floor at build. */
  providerMin: Raw;
  route: RouteHop[];
  /** Fees the provider discloses (platform fees are refused at parse time). */
  fees: FeeLine[];
  providerImpactPct: number | null;
  quotedAt: UnixMs;
  /** The provider's expiry, if it states one. */
  expiresAt: UnixMs | null;
  /** Stable hash of the route, for the offer id. */
  routeHash: string;
  /** What build needs to re-quote the same route. Server-only; never serialised to clients. */
  payload: unknown;
}

export type QuoteResult =
  | { ok: true; quote: ProviderQuote }
  | { ok: false; status: Exclude<ProviderStatus, "ok"> };

export type BuildResult =
  | { ok: true; parts: SwapParts }
  | { ok: false; status: Exclude<ProviderStatus, "ok"> };

export interface Provider {
  id: ProviderId;
  kind: ProviderKind;
  needsKey: boolean;
  needsWallet: boolean;
  /** The swap programs and discriminators this provider may use, with provenance. */
  rules: readonly SwapProgramRule[];
  quote(request: QuoteRequest, ctx: ProviderContext): Promise<QuoteResult>;
  /** Re-quotes from the endpoint we execute for this taker and returns one swap instruction. */
  build(quote: ProviderQuote, taker: Wallet, ctx: ProviderContext): Promise<BuildResult>;
}

export interface ProviderRegistry {
  /** Enabled providers in PROVIDER_ORDER. */
  list(): readonly Provider[];
  get(id: ProviderId): Provider | null;
  /** Union of the enabled providers' rules, for the policy check. */
  rules(): readonly SwapProgramRule[];
}

/** Credentials per provider that takes them (config); a provider left out has none. */
export type ProviderKeys = Readonly<Partial<Record<ProviderId, ProviderCredential | null>>>;
