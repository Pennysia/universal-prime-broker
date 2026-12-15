import { planProfile } from "@upb/coingecko/plan";
import type { CoinGecko } from "@upb/coingecko/types";
import { createCgWebSocket, type WsFactory, type WsSocketLike } from "@upb/coingecko/ws";
import { secret } from "@upb/config/secret";
import { mint, priceE18, unixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { unwiredCoinGecko } from "../../infra/unwired";
import { createStreamHandler, MAX_SSE_CLIENTS, STREAM_RETRY_MS } from "./stream";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

const decoder = new TextDecoder();
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const { value, done } = await reader.read();
  if (done || value === undefined) return "";
  return decoder.decode(value);
}

describe("createStreamHandler", () => {
  it("streams initial market event, periodic updates and heartbeats, and cleans up on abort", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    let priceStep = 0;

    const coingecko: Pick<CoinGecko, "shopPrices"> = {
      async shopPrices(mints) {
        priceStep += 1;
        const map = new Map();
        for (const m of mints) {
          map.set(m, {
            value: {
              value: priceE18(BigInt(150 + priceStep) * 10n ** 18n),
              base: m,
              quote: "usd" as const,
            },
            source: { id: "coingecko" as const, endpoint: "simple/token_price" },
            observedAt: clock.now(),
            fetchedAt: clock.now(),
          });
        }
        return map;
      },
    };

    const stream = createStreamHandler({
      coingecko,
      clock,
      timers,
      log,
      tokens: REVIEWED_TOKENS.slice(0, 2),
      broadcastMs: 5_000,
      heartbeatMs: 7_000,
      maxLifetimeMs: 60_000,
    });
    expect(stream.route.access).toBe("public");

    const app = routeHarness([stream.route], { clock, log, timers });
    const abort = new AbortController();
    const response = await app.fetch(
      new Request(`http://api.test/api/v1/stream?mints=${SOL}`, { signal: abort.signal }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    expect(stream.clientCount()).toBe(1);

    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("expected readable stream body");

    // 1. retry directive
    expect(await readChunk(reader)).toBe(`retry: ${STREAM_RETRY_MS}\n\n`);

    // 2. initial market event (filtered to requested SOL only)
    await flush();
    const initial = await readChunk(reader);
    expect(initial).toContain("event: market\n");
    const initialJson = JSON.parse(initial.split("data: ")[1] ?? "{}");
    expect(initialJson.source).toBe("coingecko");
    expect(initialJson.prices).toEqual([{ mint: SOL, priceUsd: 151, observedAt: clock.now() }]);

    // 3. periodic market broadcast at 5s
    timers.tick(5_000);
    await flush();
    const second = await readChunk(reader);
    expect(second).toContain("event: market\n");
    const secondJson = JSON.parse(second.split("data: ")[1] ?? "{}");
    expect(secondJson.prices[0]?.priceUsd).toBe(152);

    // 4. periodic heartbeat at 7s
    timers.tick(2_000);
    const beat = await readChunk(reader);
    expect(beat).toContain("event: heartbeat\n");
    const beatJson = JSON.parse(beat.split("data: ")[1] ?? "{}");
    expect(beatJson.ts).toBe(clock.now());

    // 5. abort cleans up client and stops background timers
    abort.abort();
    expect(stream.clientCount()).toBe(0);
    expect(timers.pending()).toBe(0);
    const ended = await reader.read();
    expect(ended.done).toBe(true);
  });

  it("enforces MAX_SSE_CLIENTS cap and recovers slots after disconnect or closeAll", async () => {
    expect(MAX_SSE_CLIENTS).toBe(100);
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();

    const stream = createStreamHandler({
      coingecko: unwiredCoinGecko(clock),
      clock,
      timers,
      log,
      maxClients: 2,
      loadMarket: async (mints) => ({
        prices: mints.map((m) => ({ mint: m, priceUsd: null, observedAt: null })),
        observedAt: null,
        source: null,
        reason: "prices_unavailable",
      }),
    });
    const app = routeHarness([stream.route], { clock, log, timers });

    const c1 = new AbortController();
    const c2 = new AbortController();
    const r1 = await app.fetch(new Request("http://api.test/api/v1/stream", { signal: c1.signal }));
    const r2 = await app.fetch(new Request("http://api.test/api/v1/stream", { signal: c2.signal }));
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(stream.clientCount()).toBe(2);

    // Third client is refused with 503 unavailable.
    const r3 = await app.fetch("/api/v1/stream");
    expect(r3.status).toBe(503);
    const body3 = (await r3.json()) as { error: { code: string; detail?: { reason?: string } } };
    expect(body3.error.code).toBe("unavailable");
    expect(body3.error.detail?.reason).toBe("stream_capacity");

    // Disconnect one -> slot frees up.
    c1.abort();
    expect(stream.clientCount()).toBe(1);
    const r4 = await app.fetch("/api/v1/stream");
    expect(r4.status).toBe(200);
    expect(stream.clientCount()).toBe(2);

    // closeAll closes every active stream and clears timers.
    stream.closeAll();
    expect(stream.clientCount()).toBe(0);
    expect(timers.pending()).toBe(0);
  });

  it("validates ?mints= query parameter and closes stream at maxLifetimeMs", async () => {
    const clock = fixedClock(unixMs(1_700_000_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    const stream = createStreamHandler({
      coingecko: unwiredCoinGecko(clock),
      clock,
      timers,
      log,
      maxLifetimeMs: 30_000,
    });
    const app = routeHarness([stream.route], { clock, log, timers });

    const badMint = await app.fetch(`/api/v1/stream?mints=not-a-mint`);
    expect(badMint.status).toBe(400);

    const extraParam = await app.fetch(`/api/v1/stream?mints=${USDC}&foo=bar`);
    expect(extraParam.status).toBe(400);

    const res = await app.fetch(`/api/v1/stream?mints=${USDC}`);
    expect(res.status).toBe(200);
    expect(stream.clientCount()).toBe(1);

    timers.tick(30_000);
    expect(stream.clientCount()).toBe(0);
    expect(timers.pending()).toBe(0);
  });

  it("cleans up on reader.cancel() and fails closed when shopPrices throws", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const failingCg: Pick<CoinGecko, "shopPrices"> = {
      async shopPrices() {
        throw new Error("upstream down");
      },
    };
    const stream = createStreamHandler({
      coingecko: failingCg,
      clock,
      timers,
      log,
      tokens: REVIEWED_TOKENS.slice(0, 1),
    });
    const app = routeHarness([stream.route], { clock, log, timers });
    const res = await app.fetch("/api/v1/stream");
    expect(res.status).toBe(200);
    expect(stream.clientCount()).toBe(1);

    const reader = res.body?.getReader();
    if (reader === undefined) throw new Error("expected body");
    await readChunk(reader); // retry
    await flush();
    const chunk = await readChunk(reader);
    const payload = JSON.parse(chunk.split("data: ")[1] ?? "{}");
    expect(payload.source).toBeNull();
    expect(payload.reason).toBe("upstream_unavailable");
    expect(payload.prices[0]?.priceUsd).toBeNull();

    await reader.cancel();
    expect(stream.clientCount()).toBe(0);
    expect(timers.pending()).toBe(0);
  });

  it("multiplexes 1 CoinGecko WS G1 subscription across N SSE clients and falls back on disconnect", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const log = captureLog();
    const apiSecret = secret("test-pro-stream-key-never-leak-987654");

    interface MockSock extends WsSocketLike {
      readonly sent: string[];
      emitOpen(): void;
      emitMessage(data: string): void;
      emitClose(): void;
    }
    const sockets: MockSock[] = [];
    const createSocket: WsFactory = () => {
      const listeners: Record<string, ((ev?: unknown) => void)[]> = {
        open: [],
        close: [],
        error: [],
        message: [],
      };
      let readyState = 0;
      const sock: MockSock = {
        sent: [],
        get readyState() {
          return readyState;
        },
        send: (d) => sock.sent.push(d),
        close: () => {
          readyState = 3;
          for (const fn of listeners["close"] ?? []) fn({ code: 1000 });
        },
        addEventListener(type, fn) {
          listeners[type]?.push(fn as (ev?: unknown) => void);
        },
        emitOpen() {
          readyState = 1;
          for (const fn of listeners["open"] ?? []) fn();
        },
        emitMessage(data) {
          for (const fn of listeners["message"] ?? []) fn({ data });
        },
        emitClose() {
          readyState = 3;
          for (const fn of listeners["close"] ?? []) fn({ code: 1006 });
        },
      };
      sockets.push(sock);
      return sock;
    };

    const ws = createCgWebSocket({
      key: apiSecret,
      plan: () => ({
        state: "resolved",
        profile: planProfile("analyst"),
        resolvedAt: clock.now(),
      }),
      clock,
      timers,
      log,
      createSocket,
    });

    let restCalls = 0;
    const coingecko = {
      ws,
      async shopPrices(mints: readonly ReturnType<typeof mint>[]) {
        restCalls += 1;
        const map = new Map();
        for (const m of mints) {
          map.set(m, {
            value: { value: priceE18(150n * 10n ** 18n), base: m, quote: "usd" as const },
            source: { id: "coingecko" as const, endpoint: "simple/token_price" },
            observedAt: clock.now(),
            fetchedAt: clock.now(),
          });
        }
        return map;
      },
    };

    const stream = createStreamHandler({
      coingecko,
      clock,
      timers,
      log,
      tokens: REVIEWED_TOKENS.slice(0, 2),
      broadcastMs: 5_000,
      heartbeatMs: 15_000,
      maxLifetimeMs: 60_000,
    });
    const app = routeHarness([stream.route], { clock, log, timers });

    const c1 = new AbortController();
    const c2 = new AbortController();
    const r1 = await app.fetch(
      new Request(`http://api.test/api/v1/stream?mints=${SOL}`, { signal: c1.signal }),
    );
    const r2 = await app.fetch(
      new Request(`http://api.test/api/v1/stream?mints=${SOL}`, { signal: c2.signal }),
    );
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    // 2 clients requesting SOL share 1 upstream G1 subscription.
    expect(stream.wsSubscriptionCount()).toBe(1);
    const sock = sockets[0];
    expect(sock).toBeDefined();
    sock?.emitOpen();
    expect(stream.transport()).toBe("ws");
    expect(ws.state().activeSubscriptions.G1).toBe(1);

    const reader1 = r1.body?.getReader();
    const reader2 = r2.body?.getReader();
    if (!reader1 || !reader2) throw new Error("expected readers");
    await readChunk(reader1); // retry
    await readChunk(reader2); // retry
    await flush();
    await readChunk(reader1); // initial snapshot
    await readChunk(reader2); // initial snapshot

    const restAfterInit = restCalls;
    // Periodic timer tick skips redundant REST polling while WS is open.
    timers.tick(5_000);
    await flush();
    expect(restCalls).toBe(restAfterInit);

    // Incoming G1 tick pushes immediately to both SSE clients.
    sock?.emitMessage(
      JSON.stringify({
        c: "G1",
        n: "solana",
        ta: SOL,
        p: 164.25,
        t: 1_797_000_006,
      }),
    );
    const wsChunk1 = await readChunk(reader1);
    const wsChunk2 = await readChunk(reader2);
    expect(wsChunk1).not.toContain(apiSecret.reveal());
    const p1 = JSON.parse(wsChunk1.split("data: ")[1] ?? "{}");
    const p2 = JSON.parse(wsChunk2.split("data: ")[1] ?? "{}");
    expect(p1.transport).toBe("ws");
    expect(p1.prices[0]?.priceUsd).toBe(164.25);
    expect(p2.prices[0]?.priceUsd).toBe(164.25);

    // WS disconnects -> falls back cleanly to REST polling on next broadcast tick.
    sock?.emitClose();
    expect(stream.transport()).toBe("polling");
    timers.tick(5_000);
    await flush();
    expect(restCalls).toBe(restAfterInit + 1);
    const fallbackChunk = await readChunk(reader1);
    expect(JSON.parse(fallbackChunk.split("data: ")[1] ?? "{}").transport).toBe("polling");

    // Closing one client keeps upstream sub; closing both clears it completely.
    c1.abort();
    expect(stream.wsSubscriptionCount()).toBe(1);
    c2.abort();
    expect(stream.wsSubscriptionCount()).toBe(0);
    expect(ws.state().activeSubscriptions.G1).toBe(0);
    ws.stop();
    expect(JSON.stringify(log.entries)).not.toContain(apiSecret.reveal());
  });
});
