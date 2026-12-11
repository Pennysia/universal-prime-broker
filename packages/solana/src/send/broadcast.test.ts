import { getBase58Decoder } from "@solana/kit";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { sendTransaction } from "../rpc/send";
import { testCaller, testUrl } from "../rpc/test-helpers";
import { isAlreadyProcessed } from "../rpc/transport";
import { broadcast } from "./broadcast";
import { createSender } from "./sender";

const SIG = new Uint8Array(64).fill(4);
const WIRE = Uint8Array.from([1, ...SIG, 0x80, 1, 0, 0, 9, 9]);
const SIG58 = getBase58Decoder().decode(SIG);
const RPC_KEY = "POST https://rpc.test/?api-key=SECRET-KEY";
const SENDER_KEY = "POST https://sender.test/fast?swqos_only=true";

type Answer = { status?: number; json?: unknown };
const ok: Answer = { json: { jsonrpc: "2.0", id: 1, result: SIG58 } };

/** Echoes the request id, as a JSON-RPC node does. */
function reply(answer: Answer) {
  return async (request: Request) => {
    const { id } = (await request.json()) as { id: number };
    const body =
      answer.json === undefined ? "busy" : JSON.stringify({ ...(answer.json as object), id });
    return new Response(body, { status: answer.status ?? 200 });
  };
}

function setup(rpcAnswer: Answer, senderAnswer: Answer | null) {
  const routes: Parameters<typeof fixtureFetch>[0] = { [RPC_KEY]: reply(rpcAnswer) };
  if (senderAnswer !== null) routes[SENDER_KEY] = reply(senderAnswer);
  const { fetch, calls } = fixtureFetch(routes);
  const clock = fixedClock();
  const deps = { clock, timers: fakeTimers(clock), log: captureLog() };
  const caller = testCaller(fetch, deps);
  const sender =
    senderAnswer === null
      ? null
      : createSender({ url: testUrl("https://sender.test/fast?swqos_only=true"), fetch, ...deps });
  return {
    calls,
    sender,
    rpc: { sendTransaction: (wire: Uint8Array) => sendTransaction(caller, wire) },
    clock,
  };
}

const params = async (call: { request: Request }) =>
  ((await call.request.clone().json()) as { params: unknown[] }).params;

describe("broadcast", () => {
  it("sends identical bytes to Sender and the RPC", async () => {
    const { calls, sender, rpc } = setup(ok, ok);
    const result = await broadcast({ rpc, sender }, WIRE);
    expect(result).toEqual({
      signature: SIG58,
      accepted: true,
      rpc: { ok: true },
      sender: { ok: true },
    });
    expect(calls.map((c) => c.key).sort()).toEqual([RPC_KEY, SENDER_KEY]);
    const [a, b] = await Promise.all(calls.map(params));
    expect(a).toEqual(b);
    expect(a).toEqual([
      Buffer.from(WIRE).toString("base64"),
      { encoding: "base64", skipPreflight: true, maxRetries: 0 },
    ]);
  });

  it("skips Sender when it is off", async () => {
    const { calls, rpc } = setup(ok, null);
    const result = await broadcast({ rpc, sender: null }, WIRE);
    expect(result).toEqual({ signature: SIG58, accepted: true, rpc: { ok: true }, sender: null });
    expect(calls.map((c) => c.key)).toEqual([RPC_KEY]);
  });

  it("never throws: one path refusing is reported, both refusing is not accepted", async () => {
    const half = setup({ status: 503 }, ok);
    const r1 = await broadcast({ rpc: half.rpc, sender: half.sender }, WIRE);
    expect(r1.accepted).toBe(true);
    expect(r1.rpc).toMatchObject({ ok: false, error: { code: "upstream_unavailable" } });
    const none = setup({ status: 503 }, { status: 429 });
    const r2 = await broadcast({ rpc: none.rpc, sender: none.sender }, WIRE);
    expect(r2).toMatchObject({ signature: SIG58, accepted: false, sender: { ok: false } });
  });

  it("does not queue a second Sender send within its 1 s budget", async () => {
    const { sender, rpc, clock } = setup(ok, ok);
    await broadcast({ rpc, sender }, WIRE);
    const again = await broadcast({ rpc, sender }, WIRE);
    expect(again.sender).toMatchObject({ ok: false, error: { code: "budget_exhausted" } });
    clock.advance(1_000);
    expect((await broadcast({ rpc, sender }, WIRE)).sender).toEqual({ ok: true });
  });

  it("allows keyed Sender sends every 20 ms without blocking the RPC path", async () => {
    const keyedUrl = "https://sender.test/fast?swqos_only=true&api-key=KEY-42";
    const { fetch } = fixtureFetch({
      [RPC_KEY]: reply(ok),
      [`POST ${keyedUrl}`]: reply(ok),
    });
    const clock = fixedClock();
    const deps = { clock, timers: fakeTimers(clock), log: captureLog() };
    const caller = testCaller(fetch, deps);
    const sender = createSender({ url: testUrl(keyedUrl), fetch, ...deps });
    const rpc = { sendTransaction: (wire: Uint8Array) => sendTransaction(caller, wire) };

    expect(sender.keyed).toBe(true);
    expect((await broadcast({ rpc, sender }, WIRE)).sender).toEqual({ ok: true });
    clock.advance(20);
    expect((await broadcast({ rpc, sender }, WIRE)).sender).toEqual({ ok: true });
  });

  it("propagates alreadyProcessed from RPC and Sender through broadcast()", async () => {
    const dup: Answer = {
      json: {
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32002,
          message: "This transaction has already been processed",
          data: { err: "AlreadyProcessed" },
        },
      },
    };
    const { sender, rpc } = setup(dup, dup);
    const result = await broadcast({ rpc, sender }, WIRE);
    expect(result.accepted).toBe(false);
    expect(result.rpc.ok).toBe(false);
    expect(result.sender?.ok).toBe(false);
    if (!result.rpc.ok) expect(isAlreadyProcessed(result.rpc.error)).toBe(true);
    if (result.sender !== null && !result.sender.ok) {
      expect(isAlreadyProcessed(result.sender.error)).toBe(true);
    }
  });
});
