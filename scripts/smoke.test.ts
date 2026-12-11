import { EventEmitter } from "node:events";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../packages/config/src/parse";
import { mint, raw, unixMs } from "../packages/core/src/model/amount";
import { ApiError } from "../packages/core/src/model/errors";
import type { QuoteBook } from "../packages/core/src/model/offer";
import type { FetchFn } from "../packages/core/src/model/runtime";
import { createApp } from "../packages/server/src/app";
import {
  bakedApiPort,
  probeQuote,
  probeSecurityGates,
  type StoppableChild,
  stopChild,
} from "./smoke";

/** The shape `next build` writes to `.next/routes-manifest.json` (Next 16). */
function manifest(destination: unknown, group = "afterFiles") {
  return {
    version: 3,
    rewrites: {
      beforeFiles: [],
      afterFiles: [],
      fallback: [],
      [group]: [{ source: "/api/:path*", destination, regex: "^/api(?:/(.*))?(?:/)?$" }],
    },
  };
}

function fakeBook(outcomes: QuoteBook["outcomes"]): QuoteBook {
  return {
    quoteId: "q_test",
    request: {
      sell: mint("So11111111111111111111111111111111111111112"),
      buy: mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
      amount: raw(1_000_000_000n),
      slippageBps: 50,
      taker: null,
    },
    createdAt: unixMs(1_700_000_000_000),
    expiresAt: unixMs(1_700_000_010_000),
    rankedBy: "net",
    offers: [],
    outcomes,
    reference: { sell: null, buy: null, marketOut: null },
  };
}

class FakeChild extends EventEmitter implements StoppableChild {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  signals: (NodeJS.Signals | number | undefined)[] = [];
  onKill: ((signal?: NodeJS.Signals | number) => boolean) | null = null;

  kill(signal?: NodeJS.Signals | number): boolean {
    this.signals.push(signal);
    if (this.onKill !== null) return this.onKill(signal);
    return true;
  }

  finish(signal: NodeJS.Signals): void {
    this.signalCode = signal;
    this.emit("exit", null, signal);
  }
}

describe("bakedApiPort", () => {
  it("reads the port the build forwards /api/* to", () => {
    expect(bakedApiPort(manifest("http://127.0.0.1:60142/api/:path*"))).toBe(60142);
    expect(bakedApiPort(manifest("http://localhost:4020/api/:path*", "beforeFiles"))).toBe(4020);
  });

  it("refuses a target that is not a local http port", () => {
    expect(bakedApiPort(manifest("https://127.0.0.1:4020/api/:path*"))).toBeNull();
    expect(bakedApiPort(manifest("http://api.example.com:4020/api/:path*"))).toBeNull();
    expect(bakedApiPort(manifest("http://127.0.0.1/api/:path*"))).toBeNull();
    expect(bakedApiPort(manifest("not a url"))).toBeNull();
    expect(bakedApiPort(manifest(4020))).toBeNull();
  });

  it("is null without an /api rewrite", () => {
    expect(
      bakedApiPort({ rewrites: { beforeFiles: [], afterFiles: [], fallback: [] } }),
    ).toBeNull();
    expect(bakedApiPort({ rewrites: [] })).toBeNull();
    expect(bakedApiPort({})).toBeNull();
    expect(bakedApiPort(null)).toBeNull();
  });
});

describe("probeQuote", () => {
  it("passes on a 200 QuoteBook with provider outcomes", async () => {
    const res = await probeQuote(async () =>
      fakeBook([
        { provider: "dflow", status: "ok", ms: 120 },
        { provider: "jupiter", status: "needs_key", ms: null },
      ]),
    );
    expect(res).toEqual({
      ok: true,
      detail: "dflow ok, jupiter needs_key",
      note: "0 offer(s), ranked by net",
    });
  });

  it("fails on a 200 QuoteBook with no outcomes", async () => {
    const res = await probeQuote(async () => fakeBook([]));
    expect(res.ok).toBe(false);
  });

  it("passes on 422 no_offers when detail carries typed provider outcomes", async () => {
    const res = await probeQuote(async () => {
      throw new ApiError("no_offers", "No offers", {
        dflow: "rate_limited",
        jupiter: "needs_key",
        raydium: "timeout",
      });
    });
    expect(res.ok).toBe(true);
    expect(res.detail).toContain("422 no_offers");
    expect(res.detail).toContain("dflow rate_limited");
  });

  it("fails on 422 no_offers when detail is empty or untyped", async () => {
    const empty = await probeQuote(async () => {
      throw new ApiError("no_offers", "No offers");
    });
    expect(empty.ok).toBe(false);

    const bogus = await probeQuote(async () => {
      throw new ApiError("no_offers", "No offers", { unknown_provider: "rate_limited" });
    });
    expect(bogus.ok).toBe(false);

    const badStatus = await probeQuote(async () => {
      throw new ApiError("no_offers", "No offers", { dflow: "exploded" });
    });
    expect(badStatus.ok).toBe(false);
  });

  it("rethrows non-no_offers errors", async () => {
    await expect(
      probeQuote(async () => {
        throw new ApiError("internal", "boom");
      }),
    ).rejects.toThrow("boom");
  });
});

describe("stopChild", () => {
  it("returns immediately when the child already exited", async () => {
    const child = new FakeChild();
    child.exitCode = 0;
    const timers = fakeTimers();
    await stopChild(child, 5_000, timers);
    expect(child.signals).toEqual([]);
    expect(timers.pending()).toBe(0);
  });

  it("sends SIGTERM, awaits exit, and cancels the SIGKILL escalation timer", async () => {
    const child = new FakeChild();
    const timers = fakeTimers();
    const stopping = stopChild(child, 5_000, timers);
    expect(child.signals).toEqual(["SIGTERM"]);
    expect(timers.pending()).toBe(1);

    child.finish("SIGTERM");
    await stopping;
    expect(timers.pending()).toBe(0);
    timers.tick(10_000);
    expect(child.signals).toEqual(["SIGTERM"]);
  });

  it("escalates to SIGKILL when the child ignores SIGTERM past graceMs", async () => {
    const child = new FakeChild();
    const timers = fakeTimers();
    const stopping = stopChild(child, 5_000, timers);
    expect(child.signals).toEqual(["SIGTERM"]);

    timers.tick(5_000);
    expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);

    child.finish("SIGKILL");
    await stopping;
    expect(timers.pending()).toBe(0);
  });

  it("resolves cleanly when kill throws ESRCH", async () => {
    const child = new FakeChild();
    child.onKill = () => {
      throw new Error("ESRCH");
    };
    const timers = fakeTimers();
    await stopChild(child, 5_000, timers);
    expect(timers.pending()).toBe(0);
  });
});

describe("probeSecurityGates", () => {
  it("passes all four fail-closed security and validation gates against the real app", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const app = await createApp(parseConfig({}), {
      clock,
      timers,
      log: captureLog(),
      random: (n) => new Uint8Array(n).fill(7),
      fetch: async () => new Response("{}", { status: 200 }),
    });
    const fetchApp: FetchFn = (input, init) =>
      app.fetch(new Request(typeof input === "string" ? input : input.toString(), init), {
        peer: "127.0.0.1",
      });

    const results = await probeSecurityGates(
      fetchApp,
      "http://127.0.0.1:4020",
      "http://127.0.0.1:3000",
    );
    expect(results).toHaveLength(4);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.map((r) => r.detail)).toEqual([
      "HTTP 503 (unavailable)",
      "HTTP 403 (cross_site)",
      "HTTP 400 (bad_request)",
      "HTTP 400 (bad_request)",
    ]);
  });

  it("marks a gate failed when status or error code does not match", async () => {
    const wrongFetch: FetchFn = async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const results = await probeSecurityGates(
      wrongFetch,
      "http://127.0.0.1:4020",
      "http://127.0.0.1:3000",
    );
    expect(results.every((r) => !r.ok)).toBe(true);
  });
});
