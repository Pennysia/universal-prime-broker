import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import { createRaptorProvider } from "./provider";
import { raptorQuoteUrl } from "./quote";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const BASE = "https://raptor.solanatracker.io";
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};
const QUOTE = `GET ${raptorQuoteUrl(BASE, request)}`;
const BUILD = `POST ${BASE}/swap-instructions`;
const fixture = (name: string) => loadFixture(FIXTURES, name) as FixtureResponse & object;
const quoteJson = () => loadFixture(FIXTURES, "quote-sol-usdc.capture-2026-12-11.json");
const instructionsJson = () =>
  loadFixture(FIXTURES, "swap-instructions-sol-usdc.capture-2026-12-11.json");

function setup(routes: Record<string, FixtureResponse | FixtureHandler>) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const provider = createRaptorProvider({ clock, timers, rules: [] });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, timers, log };
}

/** Runs a call to completion, moving fake time forward only while a timer is actually pending. */
async function drive<T>(
  promise: Promise<T>,
  timers: { tick(ms: number): void; pending(): number },
): Promise<T> {
  let done = false;
  const result = promise.finally(() => {
    done = true;
  });
  let pendingTurns = 0;
  let ticks = 0;
  // Wait out async threadpool work (WebCrypto PDA derivation, body reads) without burning ticks
  // when no fake timer is registered yet; only advance virtual time while a timer is pending.
  while (!done && ticks < 800) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (done) break;
    if (timers.pending() === 0) {
      pendingTurns = 0;
      continue;
    }
    pendingTurns += 1;
    if (pendingTurns >= 5) {
      pendingTurns = 0;
      ticks += 1;
      timers.tick(50);
    }
  }
  return result;
}

describe("createRaptorProvider", () => {
  it("quotes without a wallet and builds from the kept quote for the taker", async () => {
    const { provider, ctx, calls, clock } = setup({
      [QUOTE]: { json: quoteJson() },
      [BUILD]: { json: instructionsJson() },
    });
    expect(provider.needsWallet).toBe(false);
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "raptor",
      out: 5_903_422n,
      providerMin: 5_873_904n,
      providerImpactPct: 0,
      quotedAt: clock.now(),
      expiresAt: null,
    });

    clock.advance(1_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const accounts = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 5_902_733n,
      providerMin: 5_873_904n,
      cuHint: null,
      sourceAccount: accounts?.source,
      destinationAccount: accounts?.destination,
    });
    const body = await calls[1]?.request.json();
    expect(body).toEqual({
      userPublicKey: TAKER,
      quoteResponse: quoteJson(),
      jitRouting: "false",
      wrapUnwrapSol: false,
      txVersion: "V0",
    });
  });

  it("maps a 422 without a route to no_route", async () => {
    const { provider, ctx } = setup({ [QUOTE]: fixture("quote-no-route.docs.json") });
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "no_route" });
  });

  it.each(["swap-instructions-expired.docs.json", "swap-instructions-plan-expired.docs.json"])(
    "re-quotes once when the kept plan is gone (%s)",
    async (name) => {
      let builds = 0;
      const { provider, ctx, calls, clock, timers } = setup({
        [QUOTE]: { json: quoteJson() },
        [BUILD]: () => (builds++ === 0 ? fixture(name) : { json: instructionsJson() }),
      });
      const quoted = await provider.quote(request, ctx);
      if (!quoted.ok) throw new Error(quoted.status);
      clock.advance(1_000);
      const built = await drive(provider.build(quoted.quote, TAKER, ctx), timers);
      expect(built.ok).toBe(true);
      expect(calls.map((c) => c.key)).toEqual([QUOTE, BUILD, QUOTE, BUILD]);
    },
  );

  it("answers a 422 JSON no-route at build as no_route without re-quoting", async () => {
    const { provider, ctx, calls, clock, timers } = setup({
      [QUOTE]: { json: quoteJson() },
      [BUILD]: fixture("quote-no-route.docs.json"),
    });
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    clock.advance(1_000);
    expect(await drive(provider.build(quoted.quote, TAKER, ctx), timers)).toEqual({
      ok: false,
      status: "no_route",
    });
    expect(calls.map((c) => c.key)).toEqual([QUOTE, BUILD]);
  });

  it("gives up after one re-quote", async () => {
    const { provider, ctx, clock, timers } = setup({
      [QUOTE]: { json: quoteJson() },
      [BUILD]: fixture("swap-instructions-expired.docs.json"),
    });
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    clock.advance(1_000);
    expect(await drive(provider.build(quoted.quote, TAKER, ctx), timers)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("refuses instructions for another wallet and logs the reason", async () => {
    const { provider, ctx, clock, log } = setup({
      [QUOTE]: { json: quoteJson() },
      [BUILD]: { json: instructionsJson() },
    });
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    clock.advance(1_000);
    const other = wallet("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
    expect(await provider.build(quoted.quote, other, ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(log.events("warn")).toContain("order.refused");
  });

  it("answers rate_limited after a 429 without calling again", async () => {
    const { provider, ctx, calls, clock } = setup({ [QUOTE]: { status: 429, body: "slow" } });
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    clock.advance(1_000);
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(1);
  });

  it("backs off at most a minute however far Retry-After points", async () => {
    const { provider, ctx, calls, clock } = setup({
      [QUOTE]: { status: 429, body: "slow", headers: { "retry-after": "999999" } },
    });
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    clock.advance(60_000);
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(2);
  });

  it("refuses a payload it did not make and an unreviewed mint", async () => {
    const { provider, ctx } = setup({ [QUOTE]: { json: quoteJson() } });
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(await provider.build({ ...quoted.quote, payload: null }, TAKER, ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
    const payload = {
      ...(quoted.quote.payload as object),
      request: { ...request, buy: SOL, sell: mint("11111111111111111111111111111112") },
    };
    expect(await provider.build({ ...quoted.quote, payload }, TAKER, ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });
  });
});
