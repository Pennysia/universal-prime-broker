/**
 * Keyless live checks of the quote path (read-only; nothing is built or signed). The reviewed
 * pair SOL → USDC, 1 SOL at 50 bps:
 * 1. the market reference from CoinGecko keyless, by mint (two price calls: keyless takes one
 *    address per call, docs/spikes 2026-12-10);
 * 2. GET /api/v1/quote through the real provider registry and CoinGecko: a ranked book whose
 *    offers carry vs market, and the attribution line for the source on screen. Skipped while
 *    the registry is still the scaffold stub.
 * No values are stored or asserted beyond sanity bounds.
 */
import { createCoinGecko } from "@upb/coingecko/client";
import type { CoinGecko } from "@upb/coingecko/types";
import { parseConfig } from "@upb/config/parse";
import { decode } from "@upb/core/contract/codec";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import { SOL_MINT } from "@upb/core/fees";
import { type Mint, raw, type TokenInfo, unixMs } from "@upb/core/model/amount";
import type { TimerHandle } from "@upb/core/model/runtime";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { createProviderRegistry } from "@upb/sources/registry";
import type { ProviderRegistry } from "@upb/sources/types";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServiceApis } from "../../apis";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  isNotImplemented,
  unwiredOrderStore,
  unwiredReportStore,
  unwiredRpc,
} from "../../infra/unwired";
import { createQuoteModule } from "./module";
import { loadReference } from "./reference";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint;
const PAIR = { sell: reviewedToken(SOL_MINT) as TokenInfo, buy: reviewedToken(USDC) as TokenInfo };
const ONE_SOL = { mint: SOL_MINT, raw: raw(1_000_000_000n) };

const clock = { now: () => unixMs(Date.now()) };
const timers = {
  setTimeout: (fn: () => void, ms: number): TimerHandle => setTimeout(fn, ms),
  clearTimeout: (h: TimerHandle) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn: () => void, ms: number): TimerHandle => setInterval(fn, ms),
  clearInterval: (h: TimerHandle) => clearInterval(h as ReturnType<typeof setInterval>),
};

function registryOrNull(): ProviderRegistry | null {
  try {
    return createProviderRegistry({ jupiter: null });
  } catch (thrown) {
    if (isNotImplemented(thrown)) return null;
    throw thrown;
  }
}

describe.skipIf(!live())("quote path (live, keyless)", () => {
  const log = captureLog();
  let coingecko: CoinGecko;

  beforeAll(async () => {
    coingecko = createCoinGecko({ key: null, plan: "auto", fetch, clock, log, timers });
    await coingecko.start();
  });
  afterAll(async () => {
    await coingecko.stop();
  });

  it("joins the CoinGecko reference by mint for SOL → USDC", async () => {
    const { reference } = await loadReference(
      { coingecko, log },
      ONE_SOL,
      PAIR,
      new AbortController().signal,
    );
    expect(reference.sell?.source.id).toBe("coingecko");
    expect(reference.buy?.value.base).toBe(USDC);
    expect(reference.sell?.observedAt).not.toBeNull();
    // A SOL price between $1 and $100,000 in USDC raw units: a sanity bound only.
    expect(reference.marketOut).not.toBeNull();
    expect((reference.marketOut ?? 0n) > 1_000_000n).toBe(true);
    expect((reference.marketOut ?? 0n) < 100_000_000_000n).toBe(true);
  });

  it("quotes SOL → USDC from live providers with vs market and attribution", async (ctx) => {
    const providers = registryOrNull();
    if (providers === null) {
      ctx.skip();
      return;
    }
    const caches = createCacheFactory({ clock, log, timers });
    const instance = createQuoteModule({ fetch }).create({
      config: parseConfig({ NODE_ENV: "test" }),
      clock,
      log,
      random: (n) => crypto.getRandomValues(new Uint8Array(n)),
      timers,
      rpc: unwiredRpc(),
      coingecko,
      providers,
      cache: caches,
      stores: { orders: unwiredOrderStore(), reports: unwiredReportStore() },
      services: {
        get: <Id extends keyof ServiceApis>(id: Id): ServiceApis[Id] => {
          throw new Error(`unexpected service ${id}`);
        },
      },
    });
    const app = routeHarness(instance.routes, { clock, log, timers });
    const response = await app.fetch(
      `/api/v1/quote?sell=${SOL_MINT}&buy=${USDC}&amount=1000000000&slippageBps=50`,
    );
    expect(response.status).toBe(200);
    const decoded = decode(QuoteBookSchema, await response.text());
    if (!decoded.ok) throw new Error(decoded.issues.join("; "));
    const book = decoded.value;
    expect(book.offers.length).toBeGreaterThan(0);
    expect(book.outcomes.length).toBe(providers.list().length);
    for (const offer of book.offers) {
      expect(book.outcomes.find((o) => o.provider === offer.provider)?.status).toBe("ok");
      // Within 5 % of the market: a sanity bound, not a quality claim.
      const cost = offer.vsMarket.costCentiBps;
      expect(cost).not.toBeNull();
      expect(cost !== null && cost < 500_000n && cost > -500_000n).toBe(true);
    }
    const sources = [book.reference.sell?.source.id, book.reference.buy?.source.id].filter(
      (id) => id !== undefined,
    );
    const lines = coingecko.attribution(sources);
    expect(lines.some((line) => line.where === "trade")).toBe(true);
    caches.stop();
  });
});
