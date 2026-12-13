import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import {
  findIntentChain,
  type INTENT_CHAINS,
  INTENT_SOLVERS,
  type IntentQuoteBook,
} from "./chains";
import { buildMayanUrl } from "./parse";
import { createIntentRoutes } from "./routes";
import { createIntentRouter } from "./solvers";

const NOW = unixMs(1_797_100_000_000);
const SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_WSOL = "So11111111111111111111111111111111111111112";
const ETH_USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";

function makeApp(
  fetchFn: typeof fetch,
  opts: { solverTimeoutMs?: number; timers?: ReturnType<typeof fakeTimers> } = {},
) {
  const clock = fixedClock(NOW);
  const timers = opts.timers ?? fakeTimers(clock);
  const log = captureLog();
  const router = createIntentRouter({
    fetchFn,
    clock,
    timers,
    ...(opts.solverTimeoutMs === undefined ? {} : { solverTimeoutMs: opts.solverTimeoutMs }),
    lifiApiKey: { reveal: () => "lifi-k", toString: () => "***", toJSON: () => "***" },
    relayApiKey: { reveal: () => "relay-k", toString: () => "***", toJSON: () => "***" },
  });
  const routes = createIntentRoutes({ router });
  return { app: routeHarness(routes, { clock, log, timers }), routes, timers };
}

describe("cross-chain & Solana intent routing engine", () => {
  it("lists all 8 supported chains and 4 solvers on GET /api/v1/intents/chains", async () => {
    const { app, routes } = makeApp(async () => new Response("unused", { status: 404 }));
    expect(routes.every((r) => r.access === "public")).toBe(true);

    const res = await app.fetch("/api/v1/intents/chains");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { chains: typeof INTENT_CHAINS; solvers: string[] };
    expect(body.chains).toHaveLength(8);
    expect(body.chains.map((c) => c.id)).toEqual([
      "solana",
      "ethereum",
      "arbitrum",
      "base",
      "optimism",
      "polygon",
      "avalanche",
      "bsc",
    ]);
    expect(body.solvers).toEqual([...INTENT_SOLVERS]);
  });

  it("fans out cross-chain quotes across all 4 solvers and ranks strictly by BigInt amountOutRaw desc", async () => {
    const seenHeaders: Record<string, string | null> = {};
    const { app } = makeApp(async (input, init) => {
      const url = String(input);
      const hdrs = new Headers(init?.headers);
      if (url.includes("mayan.finance")) {
        return new Response(
          JSON.stringify({
            quotes: [
              {
                type: "SWIFT",
                expectedAmountOut: 99.946067,
                minAmountOut: 99.5,
                etaSeconds: 4,
                bridgeFee: 0.05,
                toToken: { decimals: 6 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("dln.debridge.finance/v1.0/dln/order/create-tx")) {
        return new Response(
          JSON.stringify({
            estimation: {
              dstChainTokenOut: { amount: "99920018", recommendedAmount: "99900000" },
            },
            order: { approximateFulfillmentDelay: 2 },
            protocolFeeApproximateUsdValue: 0.04,
          }),
          { status: 200 },
        );
      }
      if (url.includes("li.quest/v1/quote")) {
        seenHeaders["lifi"] = hdrs.get("x-lifi-api-key");
        return new Response(
          JSON.stringify({
            tool: "mayan",
            toolDetails: { name: "Mayan" },
            estimate: {
              toAmount: "99910000",
              toAmountMin: "98910900",
              executionDuration: 12,
              feeCosts: [{ amountUSD: "0.08" }],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.relay.link/quote")) {
        seenHeaders["relay"] = hdrs.get("x-api-key");
        return new Response(
          JSON.stringify({
            details: {
              operation: "swap",
              timeEstimate: 1,
              currencyOut: { amount: "99985000", minimumAmount: "98985150" },
            },
            fees: {
              relayer: { amountUsd: "0.02" },
              gas: { amountUsd: "0.005" },
            },
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const res = await app.fetch(
      `/api/v1/intents/quote?fromChain=ethereum&toChain=solana&fromToken=${ETH_USDC}&toToken=${SOL_USDC}&amount=100000000&slippageBps=100`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(seenHeaders["lifi"]).toBe("lifi-k");
    expect(seenHeaders["relay"]).toBe("relay-k");

    const book = (await res.json()) as IntentQuoteBook;
    expect(book.offers.map((o) => [o.solver, o.amountOutRaw])).toEqual([
      ["relay", "99985000"],
      ["mayan", "99946067"],
      ["debridge", "99920018"],
      ["lifi", "99910000"],
    ]);
    expect(book.offers[0]).toMatchObject({
      solver: "relay",
      minOutRaw: "98985150",
      etaSec: 1,
      feeUsd: "0.025",
    });
    expect(book.outcomes.every((o) => o.status === "ok")).toBe(true);
  });

  it("handles same-chain Solana routing (Mayan returns no_route, deBridge uses chain/estimation) and isolates solver errors/timeouts", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const { app } = makeApp(
      async (input, init) => {
        const url = String(input);
        if (url.includes("dln.debridge.finance/v1.0/chain/estimation")) {
          return new Response(
            JSON.stringify({
              estimation: { tokenOut: { amount: "18050000", minAmount: "17959750" } },
            }),
            { status: 200 },
          );
        }
        if (url.includes("li.quest/v1/quote")) {
          // Hung solver -> timed out cleanly without affecting deBridge or Relay.
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true,
            });
          });
        }
        if (url.includes("api.relay.link/quote")) {
          return new Response("down", { status: 503 });
        }
        return new Response("unexpected", { status: 500 });
      },
      { solverTimeoutMs: 1_500, timers },
    );

    const pending = app.fetch(
      `/api/v1/intents/quote?fromChain=solana&toChain=solana&fromToken=${SOL_WSOL}&toToken=${SOL_USDC}&amount=100000000&slippageBps=50`,
    );
    await new Promise<void>((r) => setImmediate(r));
    timers.tick(1_500);
    const res = await pending;
    expect(res.status).toBe(200);
    const book = (await res.json()) as IntentQuoteBook;
    expect(book.offers).toHaveLength(1);
    expect(book.offers[0]).toMatchObject({
      solver: "debridge",
      routeLabel: "deBridge Same-Chain",
      amountOutRaw: "18050000",
    });
    const bySolver = new Map(book.outcomes.map((o) => [o.solver, o.status]));
    expect(bySolver.get("mayan")).toBe("no_route");
    expect(bySolver.get("debridge")).toBe("ok");
    expect(bySolver.get("lifi")).toBe("timeout");
    expect(bySolver.get("relay")).toBe("unavailable");
  });

  it("rejects invalid chains, token formats, amounts, and slippageBps with HTTP 400", async () => {
    const { app } = makeApp(async () => new Response("unused", { status: 500 }));

    expect(
      (
        await app.fetch(
          `/api/v1/intents/quote?fromChain=mars&toChain=solana&fromToken=${ETH_USDC}&toToken=${SOL_USDC}&amount=100`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.fetch(
          `/api/v1/intents/quote?fromChain=ethereum&toChain=solana&fromToken=not-evm&toToken=${SOL_USDC}&amount=100`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.fetch(
          `/api/v1/intents/quote?fromChain=ethereum&toChain=solana&fromToken=${ETH_USDC}&toToken=${SOL_USDC}&amount=0`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.fetch(
          `/api/v1/intents/quote?fromChain=ethereum&toChain=solana&fromToken=${ETH_USDC}&toToken=${SOL_USDC}&amount=100&slippageBps=9999`,
        )
      ).status,
    ).toBe(400);
  });

  it("passes Mayan API key as apiKey query parameter when provided", () => {
    const from = findIntentChain("ethereum");
    const to = findIntentChain("solana");
    if (from === null || to === null) throw new Error("chains missing");
    const req = {
      fromChain: "ethereum" as const,
      toChain: "solana" as const,
      fromToken: ETH_USDC,
      toToken: SOL_USDC,
      amount: "100000000",
      slippageBps: 50,
      wallet: null,
    };
    const withoutKey = new URL(buildMayanUrl(req, from, to));
    expect(withoutKey.searchParams.get("apiKey")).toBeNull();
    const withKey = new URL(buildMayanUrl(req, from, to, "mayan-test-key"));
    expect(withKey.searchParams.get("apiKey")).toBe("mayan-test-key");
  });
});
