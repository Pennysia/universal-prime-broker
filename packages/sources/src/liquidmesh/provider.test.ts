import { createPublicKey, verify } from "node:crypto";
import { mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import { LIQUIDMESH_ROUTER_PROGRAM, LIQUIDMESH_SHARED_ALT } from "./program";
import { createLiquidMeshProvider } from "./provider";
import { LIQUIDMESH_RULES } from "./rules";
import { liquidMeshMessageHash } from "./sign";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

// RFC 8032 Section 7.1 Test Vector 1 (public test vector, never a live secret).
const TEST_SEED_B64URL = Buffer.from(
  "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
  "hex",
).toString("base64url");
const TEST_PUB_KEY = createPublicKey({
  key: Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    Buffer.from("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "hex"),
  ]),
  format: "der",
  type: "spki",
});
const TEST_API_KEY = "lm-test-api-key";

const wrapSecret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

const noRpc: Pick<Rpc, "getMultipleAccounts"> = {
  async getMultipleAccounts() {
    throw new Error("unexpected RPC call");
  },
};

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

/** Advances fake time only while a timer is pending so threadpool work never exhausts the loop. */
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

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function verifyRequestJwt(req: { url: URL; method: string; headers: Headers; body: string }) {
  expect(req.headers.get("LM-API-KEY")).toBe(TEST_API_KEY);
  const auth = req.headers.get("Authorization") ?? "";
  expect(auth.startsWith("Bearer ")).toBe(true);
  const [h, p, s] = auth.slice("Bearer ".length).split(".") as [string, string, string];
  expect(
    verify(null, Buffer.from(`${h}.${p}`, "ascii"), TEST_PUB_KEY, Buffer.from(s, "base64url")),
  ).toBe(true);
  const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as {
    tim: number;
    message: string;
    iss: string;
    iat: number;
    exp: number;
  };
  expect(claims.iss).toBe(TEST_API_KEY);
  expect(claims.exp - claims.iat).toBe(2);
  expect(claims.message).toBe(
    liquidMeshMessageHash(
      claims.tim,
      req.method as "GET" | "POST",
      `${req.url.pathname}${req.url.search}`,
      req.body,
    ),
  );
}

describe("createLiquidMeshProvider", () => {
  it("declares needsKey and needsWallet and returns needs_wallet without calling fetch when taker is null", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    let called = 0;
    const provider = createLiquidMeshProvider({
      key: wrapSecret(TEST_API_KEY),
      secret: wrapSecret(TEST_SEED_B64URL),
      clock,
      timers: null,
      rpc: noRpc,
      rules: LIQUIDMESH_RULES,
    });
    expect([provider.id, provider.kind, provider.needsKey, provider.needsWallet]).toEqual([
      "liquidmesh",
      "aggregator",
      true,
      true,
    ]);
    const ctx: ProviderContext = {
      fetch: async () => {
        called += 1;
        return jsonResponse({});
      },
      clock,
      log: captureLog(),
      signal: new AbortController().signal,
    };
    const res = await provider.quote({ ...REQ, taker: null }, ctx);
    expect(res).toEqual({ ok: false, status: "needs_wallet" });
    expect(called).toBe(0);
  });

  it("quotes with Ed25519 JWT and real taker, then builds via fresh re-quote + v0 swap", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    const quoteFixture = loadFixture(FIXTURES, "quote-wsol-usdc.constructed.json") as {
      data: Record<string, unknown>;
    };
    const initialQuoteFixture = structuredClone(quoteFixture);
    initialQuoteFixture.data["outputAmount"] = "14900000";
    const swapFixture = loadFixture(FIXTURES, "swap-v0-wsol-usdc.constructed.json");
    const seen: { url: URL; method: string; headers: Headers; body: string; at: number }[] = [];
    let quoteCalls = 0;

    const fetchMock: typeof fetch = async (input, init) => {
      const url = input instanceof URL ? input : new URL(String(input));
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? init.body : "";
      seen.push({ url, method, headers, body, at: clock.now() });
      verifyRequestJwt({ url, method, headers, body });
      if (url.pathname === "/v1/sol/quote") {
        quoteCalls += 1;
        return jsonResponse(quoteCalls === 1 ? initialQuoteFixture : quoteFixture);
      }
      if (url.pathname === "/v1/sol/swap") return jsonResponse(swapFixture);
      return jsonResponse({ code: 42102 }, 404);
    };

    const provider = createLiquidMeshProvider({
      key: wrapSecret(TEST_API_KEY),
      secret: wrapSecret(TEST_SEED_B64URL),
      clock,
      timers,
      rpc: noRpc,
      rules: LIQUIDMESH_RULES,
    });
    const ctx = (): ProviderContext => ({
      fetch: fetchMock,
      clock,
      log,
      signal: new AbortController().signal,
    });

    const quoted = await provider.quote(REQ, ctx());
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    expect(quoted.quote.out).toBe(14_900_000n);
    expect(quoted.quote.providerMin).toBe(14_825_500n);
    expect(quoted.quote.quotedAt).toBe(unixMs(1_797_000_000_000));
    expect(quoted.quote.expiresAt).toBeNull();
    expect(seen[0]?.url.searchParams.get("userAddress")).toBe(TAKER);

    // Advance past the 1 RPS pace interval, then run build (which re-quotes at a moved price + swaps).
    clock.advance(1_000);
    const built = await drive(provider.build(quoted.quote, TAKER, ctx()), timers);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    expect(built.parts.swap.programAddress).toBe(LIQUIDMESH_ROUTER_PROGRAM);
    expect(built.parts.sourceAccount).toBe(accounts?.source);
    expect(built.parts.destinationAccount).toBe(accounts?.destination);
    expect(built.parts.quotedOut).toBe(14_820_000n);
    expect(built.parts.providerMin).toBe(14_745_900n);

    // Three total calls: initial quote, build re-quote, build POST /v1/sol/swap.
    expect(seen.map((s) => `${s.method} ${s.url.pathname}`)).toEqual([
      "GET /v1/sol/quote",
      "GET /v1/sol/quote",
      "POST /v1/sol/swap",
    ]);
    // Re-quote and swap share the 1 RPS pace gate (>= 1,000 ms apart).
    expect((seen[2]?.at ?? 0) - (seen[1]?.at ?? 0)).toBeGreaterThanOrEqual(1_000);
    const swapReqBody = JSON.parse(seen[2]?.body ?? "{}") as Record<string, unknown>;
    expect(swapReqBody["userAddress"]).toBe(TAKER);
    expect(swapReqBody["slippageBps"]).toBe(50);
    expect(swapReqBody["disableSimulate"]).toBe(true);
    expect((swapReqBody["swapInfo"] as { outputAmount?: string }).outputAmount).toBe("14820000");
    expect(swapReqBody).not.toHaveProperty("commission");
    expect(swapReqBody).not.toHaveProperty("posSlippage");

    // Secrets and signed headers are never logged.
    const serialized = JSON.stringify(log.entries);
    expect(serialized).not.toContain(TEST_API_KEY);
    expect(serialized).not.toContain(TEST_SEED_B64URL);
    expect(serialized).not.toContain("Bearer ");
  });

  it("builds cleanly when POST /v1/sol/swap returns a V1 (SIMD-0385) transaction", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const quoteFixture = loadFixture(FIXTURES, "quote-wsol-usdc.constructed.json");
    const v1SwapFixture = loadFixture(FIXTURES, "swap-v1-wsol-usdc.constructed.json");

    const fetchMock: typeof fetch = async (input) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname === "/v1/sol/quote") return jsonResponse(quoteFixture);
      return jsonResponse(v1SwapFixture);
    };
    const provider = createLiquidMeshProvider({
      key: wrapSecret(TEST_API_KEY),
      secret: wrapSecret(TEST_SEED_B64URL),
      clock,
      timers,
      rpc: noRpc,
      rules: LIQUIDMESH_RULES,
    });
    const ctx: ProviderContext = {
      fetch: fetchMock,
      clock,
      log: captureLog(),
      signal: new AbortController().signal,
    };
    const quoted = await provider.quote(REQ, ctx);
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    clock.advance(1_000);
    const built = await drive(provider.build(quoted.quote, TAKER, ctx), timers);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.parts.lookupTables).toEqual([LIQUIDMESH_SHARED_ALT]);
    expect(built.parts.swap.programAddress).toBe(LIQUIDMESH_ROUTER_PROGRAM);
  });

  it("feeds HTTP 429 + Retry-After and code 40001 into the pace gate and fails closed on invalid key", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    let calls = 0;
    const provider = createLiquidMeshProvider({
      key: wrapSecret(TEST_API_KEY),
      secret: wrapSecret(TEST_SEED_B64URL),
      clock,
      timers: null,
      rpc: noRpc,
      rules: LIQUIDMESH_RULES,
    });
    const ctx: ProviderContext = {
      fetch: async () => {
        calls += 1;
        return jsonResponse({ code: 40001, msg: "Rate Limited" }, 429, { "retry-after": "5" });
      },
      clock,
      log: captureLog(),
      signal: new AbortController().signal,
    };
    expect(await provider.quote(REQ, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toBe(1);
    // Still inside the 5 s Retry-After window: blocked by pace gate with no second fetch.
    clock.advance(4_000);
    expect(await provider.quote(REQ, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toBe(1);

    // Invalid private key fails closed without making any HTTP request.
    const badKeyProvider = createLiquidMeshProvider({
      key: wrapSecret(TEST_API_KEY),
      secret: wrapSecret("not-a-valid-ed25519-key"),
      clock,
      timers: null,
      rpc: noRpc,
      rules: LIQUIDMESH_RULES,
    });
    expect(await badKeyProvider.quote(REQ, ctx)).toEqual({ ok: false, status: "unavailable" });
    expect(calls).toBe(1);
  });

  it("maps HTTP 200 code 20001 to no_route and 403 code 42106 (IP restricted) to unavailable", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const provider = createLiquidMeshProvider({
      key: wrapSecret(TEST_API_KEY),
      secret: wrapSecret(TEST_SEED_B64URL),
      clock,
      timers: null,
      rpc: noRpc,
      rules: LIQUIDMESH_RULES,
    });
    const noRouteCtx: ProviderContext = {
      fetch: async () => jsonResponse({ code: 20001, msg: "path not found" }, 200),
      clock,
      log: captureLog(),
      signal: new AbortController().signal,
    };
    expect(await provider.quote(REQ, noRouteCtx)).toEqual({ ok: false, status: "no_route" });

    clock.advance(1_000);
    const ipCtx: ProviderContext = {
      fetch: async () =>
        jsonResponse({ code: 42106, msg: "IP restricted by compliance check" }, 403),
      clock,
      log: captureLog(),
      signal: new AbortController().signal,
    };
    expect(await provider.quote(REQ, ipCtx)).toEqual({ ok: false, status: "unavailable" });
  });

  it("enforces the 1 RPS pace interval and default 10 s backoff on HTTP 200/400 code 40001", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const quoteFixture = loadFixture(FIXTURES, "quote-wsol-usdc.constructed.json");
    let calls = 0;
    let nextResponse: () => Response = () => jsonResponse(quoteFixture);

    const provider = createLiquidMeshProvider({
      key: wrapSecret(TEST_API_KEY),
      secret: wrapSecret(TEST_SEED_B64URL),
      clock,
      timers: null,
      rpc: noRpc,
      rules: LIQUIDMESH_RULES,
    });
    const ctx: ProviderContext = {
      fetch: async () => {
        calls += 1;
        return nextResponse();
      },
      clock,
      log: captureLog(),
      signal: new AbortController().signal,
    };

    // 1 RPS pacing: second call before 1,000 ms returns paced without hitting fetch.
    expect((await provider.quote(REQ, ctx)).ok).toBe(true);
    expect(calls).toBe(1);
    clock.advance(999);
    expect(await provider.quote(REQ, ctx)).toEqual({ ok: false, status: "paced" });
    expect(calls).toBe(1);
    clock.advance(1);
    expect((await provider.quote(REQ, ctx)).ok).toBe(true);
    expect(calls).toBe(2);

    // HTTP 200 envelope code 40001 without Retry-After trips the gate for the 10 s default backoff.
    clock.advance(1_000);
    nextResponse = () => jsonResponse({ code: 40001, msg: "Rate Limited" }, 200);
    expect(await provider.quote(REQ, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toBe(3);
    clock.advance(9_999);
    expect(await provider.quote(REQ, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toBe(3);
    clock.advance(1);
    nextResponse = () => jsonResponse(quoteFixture);
    expect((await provider.quote(REQ, ctx)).ok).toBe(true);
    expect(calls).toBe(4);

    // HTTP 400 code 40001 without Retry-After also trips the gate for the 10 s default backoff.
    clock.advance(1_000);
    nextResponse = () => jsonResponse({ code: 40001, msg: "Rate Limited" }, 400);
    expect(await provider.quote(REQ, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toBe(5);
    clock.advance(9_999);
    expect(await provider.quote(REQ, ctx)).toEqual({ ok: false, status: "rate_limited" });
    expect(calls).toBe(5);
    clock.advance(1);
    nextResponse = () => jsonResponse(quoteFixture);
    expect((await provider.quote(REQ, ctx)).ok).toBe(true);
    expect(calls).toBe(6);
  });
});
