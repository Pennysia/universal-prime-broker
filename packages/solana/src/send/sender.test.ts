import { getBase58Decoder } from "@solana/kit";
import type { FetchFn } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { testUrl } from "../rpc/test-helpers";
import { createSender, hasSenderApiKey, SENDER_KEYED_LIMITS, SENDER_LIMITS } from "./sender";

const SIG = new Uint8Array(64).fill(7);
const WIRE = Uint8Array.from([1, ...SIG, 0x80, 1, 0, 0, 9, 9]);
const SIG58 = getBase58Decoder().decode(SIG);

function okFetch(): FetchFn {
  return async (input, init) => {
    const { id } = (await new Request(input, init).json()) as { id: number };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: SIG58 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

describe("hasSenderApiKey", () => {
  it("detects non-empty api-key query parameters and rejects blank or absent ones", () => {
    expect(hasSenderApiKey(testUrl("https://sender.test/fast?swqos_only=true&api-key=TEST"))).toBe(
      true,
    );
    expect(hasSenderApiKey(testUrl("https://sender.test/fast?API-KEY=TEST"))).toBe(true);
    expect(hasSenderApiKey(testUrl("https://sender.test/fast?apikey=TEST"))).toBe(true);
    expect(hasSenderApiKey(testUrl("https://sender.test/fast?swqos_only=true"))).toBe(false);
    expect(hasSenderApiKey(testUrl("https://sender.test/fast?api-key="))).toBe(false);
    expect(hasSenderApiKey(testUrl("https://sender.test/fast?api-key=%20"))).toBe(false);
  });
});

describe("createSender", () => {
  it("uses keyless 1 req/s limits and warns without logging the URL when no key is set", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const sender = createSender({
      url: testUrl("https://sender.test/fast?swqos_only=true"),
      fetch: okFetch(),
      clock,
      timers,
      log,
    });
    expect(sender.keyed).toBe(false);
    expect(SENDER_LIMITS.overall).toBe(1);
    expect(log.entries).toContainEqual(
      expect.objectContaining({
        level: "warn",
        event: "boot.unwired",
        fields: { part: "sender_keyless" },
      }),
    );
    expect(JSON.stringify(log.entries)).not.toContain("sender.test");

    expect(await sender.send(WIRE)).toBe(SIG58);
    clock.advance(20);
    await expect(sender.send(WIRE)).rejects.toMatchObject({ code: "budget_exhausted" });
    clock.advance(980);
    expect(await sender.send(WIRE)).toBe(SIG58);
  });

  it("uses keyed 50 req/s (20 ms interval) limits and never logs the key", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const sender = createSender({
      url: testUrl("https://sender.test/fast?swqos_only=true&api-key=KEY-99"),
      fetch: okFetch(),
      clock,
      timers,
      log,
    });
    expect(sender.keyed).toBe(true);
    expect(SENDER_KEYED_LIMITS).toMatchObject({
      windowMs: 1_000,
      overall: 50,
      perMethod: 50,
      spacingMs: { sendTransaction: 20 },
      maxWaitMs: 0,
    });
    expect(log.entries.filter((e) => e.level === "warn")).toHaveLength(0);

    // First send passes, 10 ms later is skipped (20 ms spacing), 20 ms later passes.
    expect(await sender.send(WIRE)).toBe(SIG58);
    clock.advance(10);
    await expect(sender.send(WIRE)).rejects.toMatchObject({ code: "budget_exhausted" });
    clock.advance(10);
    expect(await sender.send(WIRE)).toBe(SIG58);
    expect(JSON.stringify(log.entries)).not.toContain("KEY-99");
  });
});
