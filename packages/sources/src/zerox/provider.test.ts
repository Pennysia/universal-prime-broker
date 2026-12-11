import { readFileSync } from "node:fs";
import { address, getAddressEncoder } from "@solana/kit";
import { mint, raw, type Wallet, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { standInsFor } from "../standins/standins";
import type { ProviderContext } from "../types";
import { ZEROX_NATIVE_SOL, ZEROX_RESERVE_BYTES, ZEROX_SETTLER_PROGRAM } from "./program";
import { createZeroxProvider, ZEROX_PACE, zeroxRequestBody } from "./provider";
import { ZEROX_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const ENDPOINT = "POST https://api.0x.org/solana/swap-instructions";
const FIXTURE_TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const REAL_TAKER = wallet("gZjvqEawFmBAhcKQiKEimJGAf5ajzxVMiUx4k76H1Xm");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};

const encoder = getAddressEncoder();
const bytesOf = (k: string) => [...encoder.encode(address(k))];
const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

/** Re-addresses the constructed fixture's byte arrays from FIXTURE_TAKER to `taker`. */
async function fixtureTextFor(
  taker: Wallet,
  file = "swap-instructions-sol-usdc.constructed.json",
): Promise<string> {
  const from = await takerAccounts(FIXTURE_TAKER, SOL, USDC);
  const to = await takerAccounts(taker, SOL, USDC);
  if (from === null || to === null) throw new Error("reviewed mints");
  let text = readFileSync(new URL(file, FIXTURES), "utf8");
  // Normalize whitespace around array elements inside the byte arrays before replacing.
  const replaceBytes = (src: string, oldKey: string, newKey: string) => {
    const oldArr = bytesOf(oldKey).join(",\\s*");
    return src.replace(new RegExp(oldArr, "g"), bytesOf(newKey).join(", "));
  };
  for (const field of ["taker", "source", "destination"] as const) {
    text = replaceBytes(text, from[field], to[field]);
  }
  return text;
}

function setup(
  routes: Record<string, FixtureResponse | FixtureHandler>,
  key = "test-0x-key",
  timersOn = true,
) {
  const clock = fixedClock();
  const timers = timersOn ? fakeTimers(clock) : null;
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const provider = createZeroxProvider({
    key: secret(key),
    clock,
    timers,
    rules: ZEROX_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, timers, log };
}

describe("zeroxRequestBody", () => {
  it("writes exact bigint digits for amount_in > 2^53 and uses wSOL mint (never native SOL)", () => {
    const big = raw(9_007_199_254_740_993n);
    const body = zeroxRequestBody({ ...request, amount: big }, address(FIXTURE_TAKER));
    expect(body).toContain('"amount_in":9007199254740993,');
    expect(body).not.toContain(ZEROX_NATIVE_SOL);
    const parsed = JSON.parse(body) as Record<string, unknown>;
    expect(parsed["token_in"]).toBe(SOL);
    expect(parsed["token_out"]).toBe(USDC);
    expect(parsed["transaction_version"]).toBe("v0");
    expect(parsed["reserve_transaction_bytes"]).toBe(ZEROX_RESERVE_BYTES);
    expect(parsed["sponsor"]).toBeUndefined();
    expect(parsed["swap_fee_ppm"]).toBeUndefined();
  });
});

describe("createZeroxProvider", () => {
  it("quotes for a stand-in and re-quotes at build for the real taker", async () => {
    const standIn = standInsFor(SOL)[0] as Wallet | undefined;
    if (standIn === undefined) throw new Error("no SOL stand-in");
    const standInBody = await fixtureTextFor(standIn);
    const realBody = await fixtureTextFor(REAL_TAKER);
    const seenTakers: string[] = [];

    const { provider, ctx, calls, clock } = setup({
      [ENDPOINT]: async (req) => {
        const parsed = JSON.parse(await req.text()) as { taker: string };
        seenTakers.push(parsed.taker);
        const body = parsed.taker === standIn ? standInBody : realBody;
        return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
      },
    });

    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "zerox",
      out: 14_850_000n,
      providerMin: 14_775_750n,
      fees: [],
      providerImpactPct: null,
      quotedAt: clock.now(),
      expiresAt: null,
    });
    expect(calls[0]?.request.headers.get("0x-api-key")).toBe("test-0x-key");
    expect(calls[0]?.request.headers.get("0x-version")).toBeNull();

    clock.advance(ZEROX_PACE.intervalMs);
    const built = await provider.build(quoted.quote, REAL_TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const realAccounts = await takerAccounts(REAL_TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 14_850_000n,
      providerMin: 14_775_750n,
      cuHint: null,
      sourceAccount: realAccounts?.source,
      destinationAccount: realAccounts?.destination,
    });
    expect(built.parts.swap.programAddress).toBe(ZEROX_SETTLER_PROGRAM);
    expect(seenTakers).toEqual([standIn, REAL_TAKER]);
    expect(calls).toHaveLength(2);
  });

  it("preserves u64 outputs above 2^53 - 1 end to end without float rounding", async () => {
    const body = await fixtureTextFor(
      FIXTURE_TAKER,
      "swap-instructions-large-amount.constructed.json",
    );
    const { provider, ctx } = setup({
      [ENDPOINT]: { body, headers: { "content-type": "application/json" } },
    });
    const quoted = await provider.quote({ ...request, taker: FIXTURE_TAKER }, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.out).toBe(9_007_199_254_740_993n);
    expect(quoted.quote.providerMin).toBe(8_962_163_258_467_289n);
  });

  it("paces consecutive calls to ZEROX_PACE and backs off on 429 Retry-After", async () => {
    const body = await fixtureTextFor(FIXTURE_TAKER);
    // Without timers, a second immediate call within ZEROX_PACE.intervalMs is answered `paced`.
    const paced = setup(
      { [ENDPOINT]: { body, headers: { "content-type": "application/json" } } },
      "k",
      false,
    );
    expect((await paced.provider.quote({ ...request, taker: FIXTURE_TAKER }, paced.ctx)).ok).toBe(
      true,
    );
    expect(await paced.provider.quote({ ...request, taker: FIXTURE_TAKER }, paced.ctx)).toEqual({
      ok: false,
      status: "paced",
    });
    expect(paced.calls).toHaveLength(1);

    const busy = setup({
      [ENDPOINT]: { status: 429, headers: { "retry-after": "15" }, body: "slow down" },
    });
    expect(await busy.provider.quote({ ...request, taker: FIXTURE_TAKER }, busy.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    busy.clock.advance(10_000);
    expect(await busy.provider.quote({ ...request, taker: FIXTURE_TAKER }, busy.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(busy.calls).toHaveLength(1);
  });

  it("maps 400 no-route, 401 auth failure, foreign payload, and unreviewed mints cleanly", async () => {
    const noRoute = setup({
      [ENDPOINT]: { status: 400, json: { code: "NO_ROUTE_FOUND", error: "No route found" } },
    });
    expect(await noRoute.provider.quote({ ...request, taker: FIXTURE_TAKER }, noRoute.ctx)).toEqual(
      { ok: false, status: "no_route" },
    );

    const authFail = setup({
      [ENDPOINT]: { status: 401, json: { message: "No API key found in request" } },
    });
    expect(
      await authFail.provider.quote({ ...request, taker: FIXTURE_TAKER }, authFail.ctx),
    ).toEqual({ ok: false, status: "unavailable" });
    // Ensure the secret key never appears in logs.
    expect(JSON.stringify(authFail.log.entries)).not.toContain("test-0x-key");

    const other = mint("11111111111111111111111111111112");
    expect(
      await authFail.provider.quote({ ...request, sell: other, taker: null }, authFail.ctx),
    ).toEqual({ ok: false, status: "needs_wallet" });
    expect(
      await authFail.provider.quote(
        { ...request, sell: other, taker: FIXTURE_TAKER },
        authFail.ctx,
      ),
    ).toEqual({ ok: false, status: "unavailable" });

    const fakeQuote = {
      provider: "zerox" as const,
      out: raw(1n),
      providerMin: raw(1n),
      route: [],
      fees: [],
      providerImpactPct: null,
      quotedAt: authFail.clock.now(),
      expiresAt: null,
      routeHash: "0000000000000000",
      payload: { provider: "jupiter" },
    };
    expect(await authFail.provider.build(fakeQuote, REAL_TAKER, authFail.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });
});
