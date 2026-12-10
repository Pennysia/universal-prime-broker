import { mint, raw, type Wallet, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { standInsFor } from "../standins/standins";
import type { ProviderContext } from "../types";
import { buildUrl, createJupiterProvider } from "./provider";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const BASE = "https://api.jup.ag";
const CAPTURED = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: CAPTURED,
};

/** The captured /build answer, re-addressed to `taker` (its wallet and both ATAs). */
async function captureFor(taker: Wallet): Promise<unknown> {
  const from = await takerAccounts(CAPTURED, SOL, USDC);
  const to = await takerAccounts(taker, SOL, USDC);
  if (from === null || to === null) throw new Error("reviewed mints");
  let text = JSON.stringify(loadFixture(FIXTURES, "build-sol-usdc.constructed.json"));
  for (const key of ["taker", "source", "destination"] as const) {
    text = text.replaceAll(from[key], to[key]);
  }
  return JSON.parse(text);
}

async function urlFor(taker: Wallet, req: QuoteRequest = request): Promise<string> {
  const accounts = await takerAccounts(taker, req.sell, req.buy);
  if (accounts === null) throw new Error("reviewed mints");
  return buildUrl(BASE, req, accounts.taker, accounts.destination).toString();
}

function setup(routes: Record<string, FixtureResponse>, key: string | null = null) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const provider = createJupiterProvider({
    key: key === null ? null : { reveal: () => key, toString: () => "***", toJSON: () => "***" },
    clock,
    timers,
    rules: [],
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, timers, log };
}

describe("createJupiterProvider", () => {
  it("quotes from /build for the taker and builds again for the real taker", async () => {
    const url = await urlFor(CAPTURED);
    const { provider, ctx, calls, clock } = setup({
      [`GET ${url}`]: { json: await captureFor(CAPTURED) },
    });
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "jupiter",
      out: 5_913_257n,
      providerMin: 5_883_691n,
      fees: [],
      quotedAt: clock.now(),
      expiresAt: null,
    });
    expect(new URL(url).searchParams.get("wrapAndUnwrapSol")).toBe("false");
    expect(new URL(url).searchParams.get("maxAccounts")).toBe("36");

    clock.advance(2_000);
    const built = await provider.build(quoted.quote, CAPTURED, ctx);
    if (!built.ok) throw new Error(built.status);
    const accounts = await takerAccounts(CAPTURED, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 5_913_257n,
      providerMin: 5_883_691n,
      cuHint: null,
      sourceAccount: accounts?.source,
      destinationAccount: accounts?.destination,
    });
    expect(built.parts.swap.programAddress).toBe("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
    expect(calls).toHaveLength(2);
    expect(calls[0]?.request.headers.get("x-api-key")).toBeNull();
  });

  it("quotes a visitor without a wallet for the first stand-in of the sell token", async () => {
    const standIn = standInsFor(SOL)[0] as Wallet | undefined;
    if (standIn === undefined) throw new Error("no stand-in for SOL");
    const url = await urlFor(standIn);
    const { provider, ctx } = setup({ [`GET ${url}`]: { json: await captureFor(standIn) } });
    const quoted = await provider.quote({ ...request, taker: null }, ctx);
    expect(quoted).toMatchObject({ ok: true, quote: { out: 5_913_257n } });
  });

  it("answers needs_wallet without a stand-in and unavailable for an unreviewed mint", async () => {
    const { provider, ctx, calls } = setup({});
    const other = mint("11111111111111111111111111111112");
    expect(await provider.quote({ ...request, sell: other, taker: null }, ctx)).toEqual({
      ok: false,
      status: "needs_wallet",
    });
    expect(await provider.quote({ ...request, sell: other }, ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });
    expect(calls).toHaveLength(0);
  });

  it("maps 400 to no_route and a 429 to rate_limited, then backs off", async () => {
    const url = await urlFor(CAPTURED);
    const noRoute = setup({ [`GET ${url}`]: { status: 400, json: { error: "No routes found" } } });
    expect(await noRoute.provider.quote(request, noRoute.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const busy = setup({ [`GET ${url}`]: { status: 429, body: "Too many requests" } });
    expect(await busy.provider.quote(request, busy.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    busy.clock.advance(5_000);
    expect(await busy.provider.quote(request, busy.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(busy.calls).toHaveLength(1);
  });

  it("answers paced when the keyless budget is spent, without calling", async () => {
    const url = await urlFor(CAPTURED);
    const { provider, ctx, calls } = setup({
      [`GET ${url}`]: { json: await captureFor(CAPTURED) },
    });
    expect((await provider.quote(request, ctx)).ok).toBe(true);
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "paced" });
    expect(calls).toHaveLength(1);
  });

  it("refuses an answer for another taker and logs the reason", async () => {
    const url = await urlFor(CAPTURED);
    const other = wallet("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
    const { provider, ctx, log } = setup({
      [`GET ${url}`]: { json: await captureFor(other) },
    });
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "invalid_response" });
    expect(log.events("warn")).toContain("quote.refused");
  });

  it("sends the key as x-api-key and refuses a payload it did not make", async () => {
    const url = await urlFor(CAPTURED);
    const { provider, ctx, calls } = setup(
      { [`GET ${url}`]: { json: await captureFor(CAPTURED) } },
      "test-key",
    );
    const quoted = await provider.quote(request, ctx);
    expect(calls[0]?.request.headers.get("x-api-key")).toBe("test-key");
    if (!quoted.ok) throw new Error(quoted.status);
    expect(
      await provider.build({ ...quoted.quote, payload: { provider: "raptor" } }, CAPTURED, ctx),
    ).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });
});
