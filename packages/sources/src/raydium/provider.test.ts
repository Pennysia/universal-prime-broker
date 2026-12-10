import { address } from "@solana/kit";
import { lamports, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { startsWith } from "../instruction";
import type { ProviderContext } from "../types";
import { raydiumComputeUrl } from "./compute";
import { createRaydiumProvider } from "./provider";
import { RAYDIUM_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const BASE = "https://transaction-v1.raydium.io";
const TAKER = wallet("projjosVCPQH49d5em7VYS7fJZzaqKixqKtus7yk416");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TABLE = address("2immgwYNHBbyVQKVGCEkgWpi53bLwWNRMB5G2nbgYV17");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};
const COMPUTE = `GET ${raydiumComputeUrl(BASE, request)}`;
const BUILD = `POST ${BASE}/transaction/swap-base-in`;
const computeJson = () => loadFixture(FIXTURES, "compute-sol-usdc.capture-2026-12-11.json");
const transactionJson = () => loadFixture(FIXTURES, "transaction-sol-usdc.capture-2026-12-11.json");

function table(): AccountInfo {
  const json = loadFixture(FIXTURES, "lookup-table-2immg.capture-2026-12-11.json") as {
    owner: string;
    lamports: string;
    space: string;
    data: string;
  };
  return {
    address: TABLE,
    owner: address(json.owner),
    lamports: lamports(BigInt(json.lamports)),
    space: BigInt(json.space),
    executable: false,
    data: new Uint8Array(Buffer.from(json.data, "base64")),
  };
}

function setup(routes: Record<string, FixtureResponse | FixtureHandler>) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [table()] };
  const provider = createRaydiumProvider({ clock, timers, rules: RAYDIUM_RULES, rpc });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, log };
}

describe("createRaydiumProvider", () => {
  it("quotes without a wallet and builds the kept compute for the taker", async () => {
    const { provider, ctx, calls, clock } = setup({
      [COMPUTE]: { json: computeJson() },
      [BUILD]: { json: transactionJson() },
    });
    expect([provider.id, provider.needsKey, provider.needsWallet]).toEqual([
      "raydium",
      false,
      false,
    ]);
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "raydium",
      out: 5_870_486n,
      providerMin: 5_841_133n,
      providerImpactPct: 0,
      quotedAt: clock.now(),
      expiresAt: null,
      fees: [],
    });

    clock.advance(1_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const accounts = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 5_870_486n,
      providerMin: 5_841_133n,
      lookupTables: [TABLE],
      cuHint: null,
      sourceAccount: accounts?.source,
      destinationAccount: accounts?.destination,
    });
    const [rule] = RAYDIUM_RULES;
    expect(built.parts.swap.programAddress).toBe(rule?.program);
    expect(rule?.discriminators.some((d) => startsWith(built.parts.swap.data, d.bytes))).toBe(true);
    const body = await calls[1]?.request.json();
    expect(body).toEqual({
      computeUnitPriceMicroLamports: "1000",
      swapResponse: computeJson(),
      txVersion: "V0",
      wallet: TAKER,
      wrapSol: false,
      unwrapSol: false,
      inputAccount: accounts?.source,
      outputAccount: accounts?.destination,
    });
  });

  it("maps ROUTE_NOT_FOUND to no_route", async () => {
    const { json } = loadFixture(FIXTURES, "compute-no-route.capture-2026-12-11.json") as {
      json: unknown;
    };
    const { provider, ctx } = setup({ [COMPUTE]: { json } });
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "no_route" });
  });

  it("refuses a transaction for another wallet and logs the reason", async () => {
    const { provider, ctx, clock, log } = setup({
      [COMPUTE]: { json: computeJson() },
      [BUILD]: { json: transactionJson() },
    });
    const quoted = await provider.quote(request, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    clock.advance(1_000);
    const other = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
    expect(await provider.build(quoted.quote, other, ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(log.events("warn")).toContain("order.refused");
  });

  it("answers rate_limited after a 429 without calling again", async () => {
    const { provider, ctx, calls, clock } = setup({ [COMPUTE]: { status: 429, body: "slow" } });
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    clock.advance(1_000);
    expect(await provider.quote(request, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toHaveLength(1);
  });

  it("answers timeout when the request deadline has already passed", async () => {
    const { provider, ctx } = setup({ [COMPUTE]: { json: computeJson() } });
    expect((await provider.quote(request, ctx)).ok).toBe(true);
    expect(await provider.quote(request, { ...ctx, signal: AbortSignal.abort() })).toEqual({
      ok: false,
      status: "timeout",
    });
  });

  it("refuses a payload it did not make and an unreviewed mint", async () => {
    const { provider, ctx } = setup({ [COMPUTE]: { json: computeJson() } });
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
