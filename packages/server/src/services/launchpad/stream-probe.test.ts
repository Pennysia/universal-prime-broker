import { planProfile } from "@upb/coingecko/plan";
import { createCgWebSocket, type WsFactory, type WsSocketLike } from "@upb/coingecko/ws";
import { secret } from "@upb/config/secret";
import { mint, raw, unixMs } from "@upb/core/model/amount";
import type { Provider, ProviderRegistry } from "@upb/sources/types";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { MAX_CACHE_AGE_MS, NewTokenFeed } from "./feed";
import { createLaunchpadService } from "./module";
import { createExecutableQuoteProbe, PROBE_AMOUNT_IN_RAW, PROBE_USDC_MINT } from "./quote-probe";
import { g4EventToLaunchpadToken } from "./stream-g4";

const MINT_A = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const MINT_B = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const POOL_A = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const POOL_B = "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm";
const decoder = new TextDecoder();
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const { value, done } = await reader.read();
  return done || value === undefined ? "" : decoder.decode(value);
}

interface MockSock extends WsSocketLike {
  readonly sent: string[];
  emitOpen(): void;
  emitMessage(data: string): void;
  emitClose(): void;
}

function makeWsFactory() {
  const sockets: MockSock[] = [];
  const createSocket: WsFactory = () => {
    const h: Record<string, ((ev?: unknown) => void)[]> = {
      open: [],
      close: [],
      error: [],
      message: [],
    };
    let state = 0;
    const sock: MockSock = {
      sent: [],
      get readyState() {
        return state;
      },
      send: (d) => sock.sent.push(d),
      close: () => {
        state = 3;
        for (const fn of h["close"] ?? []) fn({ code: 1000 });
      },
      addEventListener: (t, fn) => {
        h[t]?.push(fn as (ev?: unknown) => void);
      },
      emitOpen: () => {
        state = 1;
        for (const fn of h["open"] ?? []) fn();
      },
      emitMessage: (data) => {
        for (const fn of h["message"] ?? []) fn({ data });
      },
      emitClose: () => {
        state = 3;
        for (const fn of h["close"] ?? []) fn({ code: 1006 });
      },
    };
    sockets.push(sock);
    return sock;
  };
  return { sockets, createSocket };
}

function mockRegistry(providers: readonly Provider[]): ProviderRegistry {
  return {
    list: () => providers,
    get: (id) => providers.find((p) => p.id === id) ?? null,
    rules: () => [],
  };
}

function samplePool(
  m: ReturnType<typeof mint>,
  symbol: string,
  poolAddress: string,
  at: ReturnType<typeof unixMs>,
) {
  return {
    mint: m,
    symbol,
    name: symbol,
    poolAddress,
    dex: "pumpswap",
    priceUsd: "0.01",
    liquidityUsd: 40_000,
    volume24hUsd: 80_000,
    fdvUsd: 250_000,
    createdAt: at,
    buys24h: 50,
    sells24h: 12,
  };
}

function stubProvider(
  id: Provider["id"],
  result: Awaited<ReturnType<Provider["quote"]>>,
  needsWallet = false,
): Provider {
  return {
    id,
    kind: "amm",
    needsKey: false,
    needsWallet,
    rules: [],
    quote: async () => result,
    build: async () => ({ ok: false, status: "unavailable" }),
  };
}

describe("launchpad Pro-key feed routing", () => {
  it("routes NewTokenFeed through cg.solanaNewPools() instead of hardcoded GeckoTerminal fetch", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    let directFetchCalls = 0;
    let cgCalls = 0;

    const feed = new NewTokenFeed({
      coingecko: {
        plan: () => ({
          state: "resolved",
          profile: planProfile("analyst"),
          resolvedAt: clock.now(),
        }),
        async solanaNewPools() {
          cgCalls += 1;
          return {
            ok: true,
            value: [samplePool(MINT_A, "BONK", POOL_A, unixMs(1_796_999_900_000))],
          };
        },
      },
      fetchFn: async () => {
        directFetchCalls += 1;
        throw new Error("should not call raw geckoterminal fetch");
      },
      clock,
    });

    const res = await feed.list(new AbortController().signal);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("expected ok");
    expect(cgCalls).toBe(1);
    expect(directFetchCalls).toBe(0);
    expect(res.source).toEqual({ id: "coingecko", endpoint: "CG solana/new_pools" });
    expect(res.value[0]?.symbol).toBe("BONK");
    // Unenriched authorities stay fail-closed (never default to pass).
    expect(res.value[0]?.gates.passed).toBe(false);
    expect(res.value[0]?.gates.grade).toBe("reject");
    expect(res.value[0]?.gates.flags).toContain("mint_authority_unknown");
  });

  it("maps CoinGecko budget/rate_limited failures cleanly", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const feed = new NewTokenFeed({
      coingecko: {
        async solanaNewPools() {
          return { ok: false, reason: "budget", retryAt: null };
        },
      },
      clock,
    });
    expect(await feed.list(new AbortController().signal)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });
});

describe("launchpad $100 executable quote probe", () => {
  it("selects winning venue by exact bigint output and caches in memory", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    let jupCalls = 0;

    const jup = stubProvider("jupiter", {
      ok: true,
      quote: {
        provider: "jupiter",
        out: raw(4_000_000_000n),
        providerMin: raw(3_960_000_000n),
        route: [{ venue: "PumpSwap", inMint: PROBE_USDC_MINT, outMint: MINT_A, shareBps: 10_000 }],
        fees: [],
        providerImpactPct: 0.42,
        quotedAt: clock.now(),
        expiresAt: null,
        routeHash: "h1",
        payload: {},
      },
    });
    const origQuote = jup.quote;
    jup.quote = async (req, ctx) => {
      jupCalls += 1;
      expect(req.amount).toBe(PROBE_AMOUNT_IN_RAW);
      return origQuote(req, ctx);
    };

    const raydium = stubProvider("raydium", {
      ok: true,
      quote: {
        provider: "raydium",
        out: raw(4_120_000_000n),
        providerMin: raw(4_080_000_000n),
        route: [
          { venue: "Raydium CLMM", inMint: PROBE_USDC_MINT, outMint: MINT_A, shareBps: 5_000 },
          { venue: "Orca", inMint: PROBE_USDC_MINT, outMint: MINT_A, shareBps: 5_000 },
        ],
        fees: [],
        providerImpactPct: 0.28,
        quotedAt: clock.now(),
        expiresAt: null,
        routeHash: "h2",
        payload: {},
      },
    });

    const walletOnly = stubProvider("titan", { ok: false, status: "needs_wallet" }, true);
    const probe = createExecutableQuoteProbe({
      providers: mockRegistry([jup, raydium, walletOnly]),
      fetchFn: async () => new Response("", { status: 200 }),
      clock,
      timers,
      log,
    });

    const res = await probe(MINT_A, new AbortController().signal);
    expect(res).toMatchObject({
      executable: true,
      sizeUsd: 100,
      amountInRaw: "100000000",
      outRaw: "4120000000",
      winningVenue: "raydium",
      routeHops: 2,
      impactBps: 28,
      providersTried: 2,
      providersQuoted: 2,
      reason: null,
    });

    // Cached within 15 s TTL.
    await probe(MINT_A, new AbortController().signal);
    expect(jupCalls).toBe(1);
    expect(timers.pending()).toBe(0);
  });

  it("fails closed with explicit unquoted reason when no venue routes $100", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    const probe = createExecutableQuoteProbe({
      providers: mockRegistry([stubProvider("jupiter", { ok: false, status: "no_route" })]),
      fetchFn: async () => new Response("", { status: 200 }),
      clock,
      timers,
      log,
    });

    const res = await probe(MINT_A, new AbortController().signal);
    expect(res).toMatchObject({
      executable: false,
      winningVenue: null,
      outRaw: null,
      impactBps: null,
      reason: "no_route",
    });

    const same = await probe(PROBE_USDC_MINT, new AbortController().signal);
    expect(same.executable).toBe(false);
    expect(same.reason).toBe("same_mint");
  });
});

describe("launchpad G4 WS stream & service routes", () => {
  it("multiplexes CoinGecko WS G4 graduations fail-closed, never leaks key, and probes ?probe=1", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    const apiSecret = secret("test-launchpad-g4-key-never-leak-4321");
    const { sockets, createSocket } = makeWsFactory();
    const ws = createCgWebSocket({
      key: apiSecret,
      plan: () => ({ state: "resolved", profile: planProfile("analyst"), resolvedAt: clock.now() }),
      clock,
      timers,
      log,
      createSocket,
    });

    const service = createLaunchpadService({
      coingecko: {
        plan: () => ({
          state: "resolved",
          profile: planProfile("analyst"),
          resolvedAt: clock.now(),
        }),
        ws,
        solanaNewPools: async () => ({ ok: true, value: [] }),
      },
      providers: mockRegistry([
        stubProvider("jupiter", {
          ok: true,
          quote: {
            provider: "jupiter",
            out: raw(900_000n),
            providerMin: raw(890_000n),
            route: [
              { venue: "PumpSwap", inMint: PROBE_USDC_MINT, outMint: MINT_A, shareBps: 10_000 },
            ],
            fees: [],
            providerImpactPct: 0.55,
            quotedAt: clock.now(),
            expiresAt: null,
            routeHash: "r1",
            payload: {},
          },
        }),
      ]),
      fetchFn: async () => new Response("", { status: 200 }),
      clock,
      timers,
      log,
      stream: { pollMs: 10_000, heartbeatMs: 15_000 },
    });

    expect(service.stream.route.access).toBe("public");
    const app = routeHarness(service.routes, { clock, log, timers });

    const c1 = new AbortController();
    const c2 = new AbortController();
    const r1 = await app.fetch(
      new Request("http://api.test/api/v1/new-tokens/stream", { signal: c1.signal }),
    );
    const r2 = await app.fetch(
      new Request("http://api.test/api/v1/new-tokens/stream", { signal: c2.signal }),
    );
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    sockets[0]?.emitOpen();
    expect(service.stream.transport()).toBe("ws");
    expect(ws.state().activeSubscriptions.G4).toBe(1);

    const reader1 = r1.body?.getReader();
    const reader2 = r2.body?.getReader();
    if (!reader1 || !reader2) throw new Error("expected readers");
    await readChunk(reader1); // retry
    await readChunk(reader2); // retry
    await readChunk(reader1); // snapshot
    await readChunk(reader2); // snapshot

    sockets[0]?.emitMessage(
      JSON.stringify({
        c: "G4",
        ty: "launchpad_graduated",
        n: "solana",
        ta: MINT_A,
        tn: "GigaCat",
        tsy: "GCAT",
        pa: POOL_A,
        lpa: POOL_B,
        t: 1_797_000_005,
      }),
    );

    const ev1 = await readChunk(reader1);
    const ev2 = await readChunk(reader2);
    expect(ev1).toContain("event: graduation\n");
    expect(ev1).not.toContain(apiSecret.reveal());
    const parsed1 = JSON.parse(ev1.split("data: ")[1] ?? "{}");
    const parsed2 = JSON.parse(ev2.split("data: ")[1] ?? "{}");
    expect(parsed1.transport).toBe("ws");
    expect(parsed1.item.eventType).toBe("launchpad_graduated");
    expect(parsed1.item.token.symbol).toBe("GCAT");
    expect(parsed1.item.token.gates.passed).toBe(false);
    expect(parsed1.item.token.gates.grade).toBe("reject");
    expect(parsed2.item.token.mint).toBe(MINT_A);

    // GET /api/v1/new-tokens/:mint?probe=1 finds WS token & executes live $100 quote probe.
    const probeRes = await app.fetch(`/api/v1/new-tokens/${MINT_A}?probe=1`);
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as {
      token: { symbol: string } | null;
      executableQuote: { executable: boolean; winningVenue: string; impactBps: number };
    };
    expect(probeBody.token?.symbol).toBe("GCAT");
    expect(probeBody.executableQuote).toMatchObject({
      executable: true,
      winningVenue: "jupiter",
      impactBps: 55,
    });

    // Ring buffer evicts entries older than 24 h (Rule 13).
    clock.advance(MAX_CACHE_AGE_MS + 10_000);
    expect(service.stream.recent()).toHaveLength(0);

    c1.abort();
    c2.abort();
    expect(service.clientCount()).toBe(0);
    expect(ws.state().activeSubscriptions.G4).toBe(0);
    ws.stop();
    expect(JSON.stringify(log.entries)).not.toContain(apiSecret.reveal());
  });

  it("falls back to periodic solanaNewPools diffs on keyless/demo and rejects non-solana G4 events", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    expect(
      g4EventToLaunchpadToken(
        {
          channel: "G4",
          eventType: "dex_new",
          network: "eth",
          tokenAddress: MINT_A,
          name: "Eth",
          symbol: "ETH",
          poolAddress: POOL_A,
          launchpadPoolAddress: null,
          ts: clock.now(),
        },
        clock.now(),
      ),
    ).toBeNull();

    let call = 0;
    const service = createLaunchpadService({
      coingecko: {
        plan: () => ({
          state: "resolved",
          profile: planProfile("keyless"),
          resolvedAt: clock.now(),
        }),
        async solanaNewPools() {
          call += 1;
          const base = [samplePool(MINT_A, "FIRST", POOL_A, clock.now())];
          if (call >= 2) base.unshift(samplePool(MINT_B, "NEWPOOL", POOL_B, clock.now()));
          return { ok: true, value: base };
        },
      },
      fetchFn: async () => new Response("", { status: 200 }),
      clock,
      timers,
      log,
      stream: { pollMs: 35_000, heartbeatMs: 60_000 },
    });

    const app = routeHarness(service.routes, { clock, log, timers });
    const abort = new AbortController();
    const res = await app.fetch(
      new Request("http://api.test/api/v1/new-tokens/stream", { signal: abort.signal }),
    );
    const reader = res.body?.getReader();
    if (!reader) throw new Error("expected reader");
    await readChunk(reader); // retry
    const snap = await readChunk(reader);
    expect(JSON.parse(snap.split("data: ")[1] ?? "{}").transport).toBe("polling");
    await flush();

    // First poll after freshMs triggers SWR background refresh; heartbeat fires at 60s; next poll emits diff.
    timers.tick(35_000);
    await flush();
    timers.tick(35_000);
    await flush();
    const beatChunk = await readChunk(reader);
    expect(beatChunk).toContain("event: heartbeat\n");
    const diffChunk = await readChunk(reader);
    expect(diffChunk).toContain("event: graduation\n");
    const diffPayload = JSON.parse(diffChunk.split("data: ")[1] ?? "{}");
    expect(diffPayload.transport).toBe("polling");
    expect(diffPayload.item.eventType).toBe("pool_discovered");
    expect(diffPayload.item.token.symbol).toBe("NEWPOOL");

    abort.abort();
    expect(service.clientCount()).toBe(0);
    expect(timers.pending()).toBe(0);
  });
});
