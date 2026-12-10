/**
 * Test-only order fixtures (imported only from *.test.ts): a quoted SOL → USDC offer as the
 * quote cache holds it, a fake provider whose build answer the test chooses, and the swap
 * parts of a test router for a given taker. Every address except the reviewed mints is
 * deterministic and never a real account; the router is the solana-tx test router.
 */
import { floorAfterSlippage } from "@upb/core/bps";
import { mint, type Raw, raw, type UnixMs, unixMs, type Wallet } from "@upb/core/model/amount";
import type { Offer, QuoteRequest } from "@upb/core/model/offer";
import { addr } from "@upb/solana/balance/test-helpers";
import { TOKEN_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { deriveAta } from "@upb/solana/tx/ata";
import type { Leg } from "@upb/solana/tx/compose";
import { ROUTE_DISCRIMINATOR, ROUTER, ROUTER_RULE } from "@upb/solana/tx/testing";
import type { Address, Ix, SwapParts } from "@upb/solana/types";
import type { BuildResult, Provider, ProviderQuote } from "@upb/sources/types";
import type { QuotedOffer } from "../../apis";

export const SOL = mint(WSOL_MINT);
export const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const SOL_LEG: Leg = { mint: SOL, program: TOKEN_PROGRAM };
export const USDC_LEG: Leg = { mint: USDC, program: TOKEN_PROGRAM };

export const AMOUNT = raw(1_000_000_000n);
export const QUOTED_OUT = raw(150_000_000n);
export const SLIPPAGE_BPS = 50;
export const FLOOR = floorAfterSlippage(QUOTED_OUT, SLIPPAGE_BPS);
export const QUOTE_ID = "q_AAECAwQFBgcICQoLDA0ODw";
export const OFFER_ID = "jupiter:route-1";

export const POOL = addr(51);
export const VAULT_A = addr(52);
export const VAULT_B = addr(53);
export { ROUTER, ROUTER_RULE };

export function testOffer(at: UnixMs, out: Raw = QUOTED_OUT): Offer {
  return {
    id: OFFER_ID,
    provider: "jupiter",
    sell: { mint: SOL, raw: AMOUNT },
    out: { mint: USDC, raw: out },
    floor: { raw: floorAfterSlippage(out, SLIPPAGE_BPS), enforcedBy: "lighthouse" },
    fees: [],
    net: { gross: out, fees: null, net: null, conversion: [] },
    vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
    route: { hops: [{ venue: "Test pool", inMint: SOL, outMint: USDC, shareBps: 10_000 }] },
    providerImpactPct: null,
    quotedAt: at,
    expiresAt: unixMs(at + 10_000),
  };
}

export function quotedOffer(at: UnixMs, patch: { taker?: Wallet | null } = {}): QuotedOffer {
  const offer = testOffer(at);
  const request: QuoteRequest = {
    sell: SOL,
    buy: USDC,
    amount: AMOUNT,
    slippageBps: SLIPPAGE_BPS,
    taker: patch.taker ?? null,
  };
  const providerQuote: ProviderQuote = {
    provider: "jupiter",
    out: offer.out.raw,
    providerMin: offer.floor.raw,
    route: offer.route.hops,
    fees: [],
    providerImpactPct: null,
    quotedAt: at,
    expiresAt: null,
    routeHash: "route-1",
    payload: { test: true },
  };
  return {
    offer,
    request,
    providerQuote,
    book: {
      quoteId: QUOTE_ID,
      reference: { sell: null, buy: null, marketOut: null },
      createdAt: at,
    },
  };
}

/** A router swap: taker (signer), input, output, two vaults, the pool, then route args. */
export function routerSwap(taker: Address, input: Address, output: Address): Ix {
  return {
    programAddress: ROUTER,
    accounts: [
      { address: taker, role: "ws" },
      { address: input, role: "w" },
      { address: output, role: "w" },
      { address: VAULT_A, role: "w" },
      { address: VAULT_B, role: "w" },
      { address: POOL, role: "r" },
    ],
    data: Uint8Array.from([...ROUTE_DISCRIMINATOR, 7, 7, 7]),
  };
}

/** The parts a provider hands back for `taker`, selling `sell` for `buy`. */
export async function routerParts(
  taker: Wallet,
  sell: Leg = SOL_LEG,
  buy: Leg = USDC_LEG,
  patch: Partial<SwapParts> = {},
): Promise<SwapParts> {
  const wallet = taker as string as Address;
  const [input, output] = await Promise.all([
    deriveAta(wallet, sell.mint, sell.program),
    deriveAta(wallet, buy.mint, buy.program),
  ]);
  return {
    swap: routerSwap(wallet, input, output),
    lookupTables: [],
    quotedOut: QUOTED_OUT,
    providerMin: FLOOR,
    cuHint: 200_000,
    sourceAccount: input,
    destinationAccount: output,
    ...patch,
  };
}

export interface FakeProvider extends Provider {
  builds: { quote: ProviderQuote; taker: Wallet }[];
}

/** A provider whose build answers `answer(taker)`; it never quotes. */
export function fakeProvider(answer: (taker: Wallet) => Promise<BuildResult>): FakeProvider {
  const builds: FakeProvider["builds"] = [];
  return {
    id: "jupiter",
    kind: "aggregator",
    needsKey: false,
    needsWallet: false,
    rules: [ROUTER_RULE],
    builds,
    quote: async () => ({ ok: false, status: "unavailable" }),
    build: async (quote, taker) => {
      builds.push({ quote, taker });
      return answer(taker);
    },
  };
}
