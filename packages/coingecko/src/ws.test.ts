import { unixMs } from "@upb/core/model/amount";
import type { PlanId } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { testSecret } from "./harness.test";
import { planProfile } from "./plan";
import type { PlanState } from "./types";
import {
  CG_WS_URL,
  createCgWebSocket,
  WS_PING_INTERVAL_MS,
  WS_PONG_TIMEOUT_MS,
  WS_RECONNECT_BASE_MS,
  WS_RECONNECT_MAX_MS,
  type WsFactory,
  type WsSocketLike,
} from "./ws";
import type {
  CgWsNewTokenEvent,
  CgWsSimplePriceEvent,
  CgWsTokenPriceEvent,
  CgWsTradeEvent,
} from "./ws-parse";

interface MockSocket extends WsSocketLike {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly sent: string[];
  closedWith: { code?: number; reason?: string } | null;
  emitOpen(): void;
  emitMessage(data: unknown): void;
  emitClose(code?: number, reason?: string): void;
}

function createMockFactory() {
  const sockets: MockSocket[] = [];
  const factory: WsFactory = (url, init) => {
    const handlers: Record<string, ((ev?: unknown) => void)[]> = {
      open: [],
      close: [],
      error: [],
      message: [],
    };
    let state = 0;
    const sock: MockSocket = {
      url,
      headers: init.headers,
      sent: [],
      closedWith: null,
      get readyState() {
        return state;
      },
      send(data) {
        sock.sent.push(data);
      },
      close(code, reason) {
        if (state === 3) return;
        state = 3;
        sock.closedWith = {
          ...(code !== undefined ? { code } : {}),
          ...(reason !== undefined ? { reason } : {}),
        };
        for (const fn of handlers["close"] ?? []) fn({ code, reason });
      },
      addEventListener(type, listener) {
        handlers[type]?.push(listener as (ev?: unknown) => void);
      },
      emitOpen() {
        state = 1;
        for (const fn of handlers["open"] ?? []) fn();
      },
      emitMessage(data) {
        for (const fn of handlers["message"] ?? []) fn({ data });
      },
      emitClose(code = 1006, reason = "") {
        state = 3;
        for (const fn of handlers["close"] ?? []) fn({ code, reason });
      },
    };
    sockets.push(sock);
    return sock;
  };
  return { sockets, factory };
}

function resolvedPlan(id: PlanId): PlanState {
  return { state: "resolved", profile: planProfile(id), resolvedAt: unixMs(1_797_000_000_000) };
}

describe("createCgWebSocket", () => {
  it("fails closed into disabled state on keyless and demo plans without opening a socket", () => {
    for (const planId of ["keyless", "demo"] as const) {
      const clock = fixedClock();
      const timers = fakeTimers(clock);
      const log = captureLog();
      const { sockets, factory } = createMockFactory();
      const ws = createCgWebSocket({
        key: planId === "keyless" ? null : testSecret,
        plan: () => resolvedPlan(planId),
        clock,
        timers,
        log,
        createSocket: factory,
      });
      ws.start();
      expect(ws.state()).toMatchObject({ status: "disabled", reason: "plan_requires_pro" });
      expect(sockets).toHaveLength(0);
      ws.stop();
    }
  });

  it("connects with x-cg-pro-api-key header, ref-counts G1/G2/G4/C1 subscriptions, and dispatches events", () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const { sockets, factory } = createMockFactory();
    const ws = createCgWebSocket({
      key: testSecret,
      plan: () => resolvedPlan("analyst"),
      clock,
      timers,
      log,
      createSocket: factory,
    });

    const g1Events: CgWsTokenPriceEvent[] = [];
    const g2Events: CgWsTradeEvent[] = [];
    const g4Events: CgWsNewTokenEvent[] = [];
    const c1Events: CgWsSimplePriceEvent[] = [];

    const unsubG1a = ws.subscribeTokenPrice(
      "solana:So11111111111111111111111111111111111111112",
      (e) => g1Events.push(e),
    );
    const unsubG1b = ws.subscribeTokenPrice(
      "solana:So11111111111111111111111111111111111111112",
      (e) => g1Events.push(e),
    );
    const unsubG2 = ws.subscribePoolTrades(
      "solana:58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
      (e) => g2Events.push(e),
    );
    const unsubG4 = ws.subscribeNewTokens("solana", (e) => g4Events.push(e));
    const unsubC1 = ws.subscribeSimplePrice("solana", (e) => c1Events.push(e));

    ws.start();
    expect(sockets).toHaveLength(1);
    const sock = sockets[0];
    expect(sock?.url).toBe(CG_WS_URL);
    expect(sock?.headers).toEqual({ "x-cg-pro-api-key": testSecret.reveal() });

    sock?.emitOpen();
    expect(ws.state().status).toBe("open");
    expect(ws.state().activeSubscriptions).toEqual({ C1: 1, G1: 1, G2: 1, G4: 1 });

    // ActionCable requires waiting for confirm_subscription before sending command:"message".
    expect(sock?.sent.every((f) => f.includes('"command":"subscribe"'))).toBe(true);
    expect(sock?.sent.some((f) => f.includes('"command":"message"'))).toBe(false);

    for (const chName of [
      "CGSimplePrice",
      "OnchainSimpleTokenPrice",
      "OnchainTrade",
      "OnchainNewToken",
    ]) {
      sock?.emitMessage(
        JSON.stringify({
          type: "confirm_subscription",
          identifier: JSON.stringify({ channel: chName }),
        }),
      );
    }
    expect(sock?.sent.filter((f) => f.includes('"command":"message"'))).toHaveLength(4);

    // Dispatch events across all 4 channels.
    sock?.emitMessage(
      JSON.stringify({
        c: "G1",
        n: "solana",
        ta: "So11111111111111111111111111111111111111112",
        p: 152.5,
        pp: 3.1,
        v: 1_000_000,
        r: 500_000,
        t: 1_797_000_000,
      }),
    );
    sock?.emitMessage(
      JSON.stringify({
        c: "G2",
        n: "solana",
        pa: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
        tx: "sigTrade1",
        txf: "wallet1",
        bn: 300_000_001,
        ty: "b",
        to: 10,
        toq: 1525,
        vo: 1525,
        pu: 152.5,
        t: 1_797_000_000_500,
      }),
    );
    sock?.emitMessage(
      JSON.stringify({
        c: "G4",
        ty: "launchpad_graduated",
        n: "solana",
        ta: "3Qr2PLuK7tQpJ973RB25keVqNVv4iFRPyBq8ms6Cpump",
        tn: "GIGACAT",
        tsy: "GCAT",
        pa: "poolGrad1",
        lpa: "pumpPool1",
        t: 1_797_000_001,
      }),
    );
    sock?.emitMessage(
      JSON.stringify({
        c: "C1",
        i: "solana",
        vs: "usd",
        p: 152.4,
        pp: 2.9,
        m: 72_000_000_000,
        v: 3_000_000_000,
        t: 1_797_000_002,
      }),
    );

    expect(g1Events).toHaveLength(2);
    expect(g2Events[0]).toMatchObject({
      side: "buy",
      txHash: "sigTrade1",
      blockNumber: 300_000_001n,
    });
    expect(g4Events[0]).toMatchObject({
      eventType: "launchpad_graduated",
      symbol: "GCAT",
      launchpadPoolAddress: "pumpPool1",
    });
    expect(c1Events[0]).toMatchObject({ coinId: "solana", price: 152.4 });

    // Ref-count check: first unsubscribe keeps G1 active (ref=1); second unsubscribes channel.
    const beforeSent = sock?.sent.length ?? 0;
    unsubG1a();
    unsubG1a(); // idempotent
    expect(ws.state().activeSubscriptions.G1).toBe(1);
    expect(sock?.sent.length).toBe(beforeSent);

    unsubG1b();
    expect(ws.state().activeSubscriptions.G1).toBe(0);
    expect(sock?.sent.at(-1)).toContain('"command":"unsubscribe"');

    unsubG2();
    unsubG4();
    unsubC1();
    ws.stop();
    expect(timers.pending()).toBe(0);
    expect(JSON.stringify(log.entries)).not.toContain(testSecret.reveal());
  });

  it("runs 10s ping / 20s pong watchdog and reconnects with capped exponential backoff", () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const { sockets, factory } = createMockFactory();
    const ws = createCgWebSocket({
      key: testSecret,
      plan: () => resolvedPlan("analyst"),
      clock,
      timers,
      log,
      createSocket: factory,
    });

    ws.subscribeSimplePrice("solana", () => undefined);
    ws.start();
    const s1 = sockets[0];
    s1?.emitOpen();

    // Server ping is answered with pong.
    s1?.emitMessage(JSON.stringify({ type: "ping" }));
    expect(s1?.sent.at(-1)).toBe(JSON.stringify({ type: "pong" }));

    // 10s ping fires; another 20s with no pong trips watchdog and closes socket.
    timers.tick(WS_PING_INTERVAL_MS);
    expect(s1?.sent.at(-1)).toBe(JSON.stringify({ type: "ping" }));
    timers.tick(WS_PONG_TIMEOUT_MS);
    expect(s1?.closedWith).toEqual({ code: 4000, reason: "pong_timeout" });
    expect(
      log.entries.some(
        (e) => e.event === "upstream.call" && e.fields["outcome"] === "pong_timeout",
      ),
    ).toBe(true);

    // Reconnect #1 after 1s -> close immediately -> #2 after 2s -> #3 after 4s -> capped at 60s.
    expect(ws.state().status).toBe("reconnecting");
    timers.tick(WS_RECONNECT_BASE_MS);
    expect(sockets).toHaveLength(2);
    sockets[1]?.emitClose();

    timers.tick(WS_RECONNECT_BASE_MS * 2);
    expect(sockets).toHaveLength(3);
    sockets[2]?.emitClose();

    for (let i = 0; i < 6; i += 1) {
      timers.tick(WS_RECONNECT_MAX_MS);
      sockets.at(-1)?.emitClose();
    }
    const countBefore = sockets.length;
    timers.tick(WS_RECONNECT_MAX_MS - 1);
    expect(sockets).toHaveLength(countBefore);
    timers.tick(1);
    expect(sockets).toHaveLength(countBefore + 1);

    // Opening resets backoff and replays subscriptions.
    sockets.at(-1)?.emitOpen();
    expect(ws.state()).toMatchObject({ status: "open", reconnectAttempts: 0 });
    expect(sockets.at(-1)?.sent.some((m) => m.includes("CGSimplePrice"))).toBe(true);

    ws.stop();
    expect(timers.pending()).toBe(0);
  });
});
