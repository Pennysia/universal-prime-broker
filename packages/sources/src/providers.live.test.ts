/**
 * Keyless live smoke for every registry provider (UPB_LIVE=1): quote 0.1 SOL → USDC without a
 * wallet, then build the swap parts for a committed stand-in that holds SOL. Read-only: nothing
 * is signed or sent. The only chain read allowed is `getMultipleAccounts` on the public RPC,
 * which Raydium's build needs to resolve its transaction's lookup tables; every other RPC
 * method throws. The parts must pass the same checks the policy makes on the swap slot.
 */

import { floorAfterSlippage } from "@upb/core/bps";
import { type Mint, mint, raw, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Timers } from "@upb/core/model/runtime";
import { createRpc } from "@upb/solana/rpc/client";
import { testUrl } from "@upb/solana/rpc/test-helpers";
import type { Rpc } from "@upb/solana/types";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "./accounts";
import { startsWith } from "./instruction";
import { createProviderRegistry } from "./registry";
import { MAX_LOOKUP_TABLES } from "./route";
import { standInsFor } from "./standins/standins";
import type { ProviderContext } from "./types";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};
const clock = { now: () => unixMs(Date.now()) };
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";

/** Reads accounts from the public RPC; any other method throws (nothing is simulated or sent). */
function readOnlyRpc(): Rpc {
  const client = createRpc({
    url: testUrl(PUBLIC_RPC),
    fetch: globalThis.fetch,
    clock,
    timers: realTimers,
    log: captureLog(),
    timeoutMs: 15_000,
  });
  return new Proxy({} as Rpc, {
    get: (_target, method) => {
      if (method === "getMultipleAccounts") return client.getMultipleAccounts;
      return () => {
        throw new Error(`live smoke reads accounts only, but rpc.${String(method)} was called`);
      };
    },
  });
}

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};

function ctx(log = captureLog()): ProviderContext {
  return { fetch, clock, log, signal: AbortSignal.timeout(15_000) };
}

/**
 * Jupiter's /build sometimes answers a shared-accounts route, which we refuse as `no_route`
 * (jupiter/NOTES.md). Ask again once, after the keyless pace interval, so the smoke checks
 * the route we take instead of failing on a route we refuse.
 */
async function once<T extends { ok: boolean }>(call: (c: ProviderContext) => Promise<T>) {
  const log = captureLog();
  const first = await call(ctx(log));
  const shared = log.entries.some((e) => e.fields["reason"] === "shared_accounts_route");
  if (first.ok || !shared) return first;
  // Live only: the provider's own gate would answer an immediate second quote `paced`.
  await new Promise<void>((resolve) => realTimers.setTimeout(resolve, 2_100));
  return call(ctx());
}

const registry = live()
  ? createProviderRegistry({ jupiter: null }, { clock, timers: realTimers, rpc: readOnlyRpc() })
  : null;

describe.skipIf(!live())("keyless providers (live)", () => {
  const providers = registry?.list() ?? [];
  const standIn = standInsFor(SOL as Mint)[0] as Wallet | undefined;

  it("include Jupiter and Raptor", () => {
    expect(providers.map((p) => p.id)).toEqual(expect.arrayContaining(["jupiter", "raptor"]));
    expect(standIn).toBeDefined();
  });

  it.each(providers.map((p) => [p.id, p] as const))(
    "%s quotes SOL → USDC and builds one allowed swap for a stand-in",
    { timeout: 45_000 },
    async (_id, provider) => {
      const quoted = await once((c) => provider.quote(request, c));
      if (!quoted.ok) throw new Error(`quote: ${quoted.status}`);
      const { quote } = quoted;
      expect(quote.out).toBeGreaterThan(0n);
      expect(quote.providerMin).toBeGreaterThanOrEqual(floorAfterSlippage(quote.out, 50));
      expect(quote.providerMin).toBeLessThanOrEqual(quote.out);
      expect(quote.route.length).toBeGreaterThan(0);

      const taker = standIn as Wallet;
      const built = await once((c) => provider.build(quote, taker, c));
      if (!built.ok) throw new Error(`build: ${built.status}`);
      const { parts } = built;
      const accounts = await takerAccounts(taker, SOL, USDC);
      expect(parts.sourceAccount).toBe(accounts?.source);
      expect(parts.destinationAccount).toBe(accounts?.destination);
      // Build re-quotes, so the price may have moved since the quote: the orders lane holds
      // providerMin to the reviewed floor. Here, only the build's own invariant.
      expect(parts.providerMin).toBeGreaterThanOrEqual(floorAfterSlippage(parts.quotedOut, 50));
      expect(parts.lookupTables.length).toBeLessThanOrEqual(MAX_LOOKUP_TABLES);

      const rule = provider.rules.find((r) => r.program === parts.swap.programAddress);
      expect(rule, "swap program is on the provider's rules").toBeDefined();
      expect(rule?.discriminators.some((d) => startsWith(parts.swap.data, d.bytes))).toBe(true);
      const signers = parts.swap.accounts.filter((a) => a.role.endsWith("s"));
      expect(new Set(signers.map((a) => String(a.address)))).toEqual(new Set([taker]));
    },
  );
});
