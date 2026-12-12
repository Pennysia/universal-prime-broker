import { secret } from "@upb/config/secret";
import { mint } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { NewTokenFeed, type TokenSafetyMetadata } from "./feed";
import { evaluateTokenGates, type LaunchpadTokenCandidate } from "./gates";
import { parseGeckoNewPools } from "./parse";
import { createLaunchpadRoutes } from "./routes";

const GOOD_MINT = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const RISKY_MINT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const POOL_A = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const POOL_B = "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm";
const AUTHORITY = "So11111111111111111111111111111111111111112";

function baseCandidate(overrides: Partial<LaunchpadTokenCandidate> = {}): LaunchpadTokenCandidate {
  return {
    mint: GOOD_MINT,
    symbol: "SAFE",
    name: "Safe Token",
    program: "spl-token",
    mintAuthority: null,
    freezeAuthority: null,
    extensions: null,
    liquidityUsd: 25_000,
    top10HoldersPct: 28.5,
    advisoryStatus: "none",
    ...overrides,
  };
}

describe("launchpad/gates", () => {
  it("passes clean SPL tokens and safe Token-2022 tokens within thresholds", () => {
    expect(evaluateTokenGates(baseCandidate())).toEqual({
      passed: true,
      grade: "pass",
      flags: [],
      reasons: [],
    });

    const safe2022 = evaluateTokenGates(
      baseCandidate({
        program: "token-2022",
        extensions: {
          transferHook: false,
          permanentDelegate: false,
          pausable: false,
          transferFeeBps: 500,
        },
      }),
    );
    expect(safe2022.passed).toBe(true);
    expect(safe2022.grade).toBe("pass");
  });

  it("rejects active mint authority or active freeze authority", () => {
    const activeMint = evaluateTokenGates(baseCandidate({ mintAuthority: AUTHORITY }));
    expect(activeMint.passed).toBe(false);
    expect(activeMint.grade).toBe("reject");
    expect(activeMint.flags).toContain("mint_authority_active");

    const activeFreeze = evaluateTokenGates(baseCandidate({ freezeAuthority: AUTHORITY }));
    expect(activeFreeze.passed).toBe(false);
    expect(activeFreeze.grade).toBe("reject");
    expect(activeFreeze.flags).toContain("freeze_authority_active");
  });

  it("rejects dangerous Token-2022 extensions and uninspected Token-2022 mints", () => {
    const hook = evaluateTokenGates(
      baseCandidate({
        program: "token-2022",
        extensions: {
          transferHook: true,
          permanentDelegate: false,
          pausable: false,
          transferFeeBps: 0,
        },
      }),
    );
    expect(hook.grade).toBe("reject");
    expect(hook.flags).toContain("token2022_transfer_hook");

    const permDel = evaluateTokenGates(
      baseCandidate({
        program: "token-2022",
        extensions: {
          transferHook: false,
          permanentDelegate: true,
          pausable: false,
          transferFeeBps: 0,
        },
      }),
    );
    expect(permDel.grade).toBe("reject");
    expect(permDel.flags).toContain("token2022_permanent_delegate");

    const pausable = evaluateTokenGates(
      baseCandidate({
        program: "token-2022",
        extensions: {
          transferHook: false,
          permanentDelegate: false,
          pausable: true,
          transferFeeBps: 0,
        },
      }),
    );
    expect(pausable.grade).toBe("reject");
    expect(pausable.flags).toContain("token2022_pausable");

    const highFee = evaluateTokenGates(
      baseCandidate({
        program: "token-2022",
        extensions: {
          transferHook: false,
          permanentDelegate: false,
          pausable: false,
          transferFeeBps: 501,
        },
      }),
    );
    expect(highFee.grade).toBe("reject");
    expect(highFee.flags).toContain("token2022_high_transfer_fee");

    const unknownExt = evaluateTokenGates(
      baseCandidate({ program: "token-2022", extensions: null }),
    );
    expect(unknownExt.grade).toBe("reject");
    expect(unknownExt.flags).toContain("token2022_extensions_unknown");
  });

  it("rejects low liquidity and high top-10 holder concentration", () => {
    const lowLiq = evaluateTokenGates(baseCandidate({ liquidityUsd: 9_999.99 }));
    expect(lowLiq.passed).toBe(false);
    expect(lowLiq.grade).toBe("reject");
    expect(lowLiq.flags).toContain("low_liquidity");

    const concentrated = evaluateTokenGates(baseCandidate({ top10HoldersPct: 50.1 }));
    expect(concentrated.passed).toBe(false);
    expect(concentrated.grade).toBe("reject");
    expect(concentrated.flags).toContain("high_holder_concentration");
  });

  it("fails closed on missing fields and advisories (never silently passing)", () => {
    const missingLiq = evaluateTokenGates(baseCandidate({ liquidityUsd: null }));
    expect(missingLiq.passed).toBe(false);
    expect(missingLiq.grade).toBe("caution");
    expect(missingLiq.flags).toContain("liquidity_unknown");

    const missingHolders = evaluateTokenGates(baseCandidate({ top10HoldersPct: null }));
    expect(missingHolders.passed).toBe(false);
    expect(missingHolders.grade).toBe("caution");
    expect(missingHolders.flags).toContain("holder_concentration_unknown");

    const unknownAuth = evaluateTokenGates(baseCandidate({ mintAuthority: undefined }));
    expect(unknownAuth.passed).toBe(false);
    expect(unknownAuth.grade).toBe("reject");
    expect(unknownAuth.flags).toContain("mint_authority_unknown");

    const blockedAdvisory = evaluateTokenGates(baseCandidate({ advisoryStatus: "blocked" }));
    expect(blockedAdvisory.grade).toBe("reject");
    expect(blockedAdvisory.flags).toContain("advisory_blocked");

    const cautionAdvisory = evaluateTokenGates(baseCandidate({ advisoryStatus: "caution" }));
    expect(cautionAdvisory.passed).toBe(false);
    expect(cautionAdvisory.grade).toBe("caution");
    expect(cautionAdvisory.flags).toContain("advisory_caution");
  });
});

function sampleGeckoPayload() {
  return {
    data: [
      {
        id: `solana_${POOL_A}`,
        type: "pool",
        attributes: {
          address: POOL_A,
          name: "SAFE / SOL",
          base_token_price_usd: "0.0125",
          reserve_in_usd: "45000.5",
          fdv_usd: "500000",
          pool_created_at: "2026-12-10T10:00:00Z",
          volume_usd: { h24: "120000" },
        },
        relationships: {
          base_token: { data: { id: `solana_${GOOD_MINT}` } },
          dex: { data: { id: "raydium" } },
        },
      },
      {
        id: `solana_${POOL_B}`,
        type: "pool",
        attributes: {
          address: POOL_B,
          name: "RUG / SOL",
          base_token_price_usd: "0.0005",
          reserve_in_usd: "3000",
          fdv_usd: "20000",
          pool_created_at: "2026-12-10T11:00:00Z",
          volume_usd: { h24: "4000" },
        },
        relationships: {
          base_token: { data: { id: `solana_${RISKY_MINT}` } },
          dex: { data: { id: "pump-fun" } },
        },
      },
    ],
    included: [
      {
        id: `solana_${GOOD_MINT}`,
        type: "token",
        attributes: { symbol: "SAFE", name: "Safe Protocol" },
      },
      {
        id: `solana_${RISKY_MINT}`,
        type: "token",
        attributes: { symbol: "RUG", name: "Risky Token" },
      },
    ],
  };
}

describe("launchpad/feed & routes", () => {
  it("normalizes GeckoTerminal new pools, enriches advisories, caches in memory, and evaluates gates", async () => {
    const clock = fixedClock(1_760_000_000_000);
    let gtCalls = 0;
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("geckoterminal")) {
        gtCalls++;
        return new Response(JSON.stringify(sampleGeckoPayload()), { status: 200 });
      }
      if (url.includes("tokens.xyz")) {
        return new Response(
          JSON.stringify({
            variants: [
              { address: GOOD_MINT, advisory: null },
              { address: RISKY_MINT, advisory: { status: "compromised", reason: "Exploit" } },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const metaMap = new Map<typeof GOOD_MINT, TokenSafetyMetadata>([
      [
        GOOD_MINT,
        {
          program: "spl-token",
          mintAuthority: null,
          freezeAuthority: null,
          extensions: null,
          holders: 4_250,
          top10HoldersPct: 22,
        },
      ],
      [
        RISKY_MINT,
        {
          program: "spl-token",
          mintAuthority: AUTHORITY,
          freezeAuthority: null,
          extensions: null,
          top10HoldersPct: 75,
        },
      ],
    ]);

    const feed = new NewTokenFeed({
      fetchFn,
      clock,
      tokensXyzApiKey: secret("test-tokens-xyz-key-1234567890"),
      enricher: async () => metaMap,
      freshMs: 30_000,
      staleMs: 60_000,
    });

    const first = await feed.list(new AbortController().signal);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("expected ok");
    expect(first.value).toHaveLength(2);
    expect(first.value[0]?.symbol).toBe("SAFE");
    expect(first.value[0]?.holders).toBe(4_250);
    expect(first.value[0]?.gates.passed).toBe(true);
    expect(first.value[1]?.symbol).toBe("RUG");
    expect(first.value[1]?.holders).toBeNull();
    expect(first.value[1]?.gates.grade).toBe("reject");
    expect(first.value[1]?.gates.flags).toContain("advisory_blocked");
    expect(gtCalls).toBe(1);

    // Second call within fresh window uses SWR memory cache
    const second = await feed.list(new AbortController().signal);
    expect(second.ok).toBe(true);
    expect(gtCalls).toBe(1);
  });

  it("fails closed when upstream fails or sends malformed data", async () => {
    expect(parseGeckoNewPools({ invalid: true })).toBeNull();
    const clock = fixedClock(1_760_000_000_000);
    const feed = new NewTokenFeed({
      fetchFn: async () => new Response("upstream down", { status: 503 }),
      clock,
    });
    const res = await feed.list(new AbortController().signal);
    expect(res).toEqual({ ok: false, reason: "upstream_unavailable" });
  });

  it("serves GET /api/v1/new-tokens and GET /api/v1/new-tokens/:mint with filters and validation", async () => {
    const clock = fixedClock(1_760_000_000_000);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const feed = new NewTokenFeed({
      fetchFn: async () => new Response(JSON.stringify(sampleGeckoPayload()), { status: 200 }),
      clock,
      enricher: async () =>
        new Map([
          [
            GOOD_MINT,
            {
              program: "spl-token",
              mintAuthority: null,
              freezeAuthority: null,
              extensions: null,
              top10HoldersPct: 20,
            },
          ],
        ]),
    });
    const app = routeHarness(createLaunchpadRoutes({ feed }), { clock, log, timers });

    const allRes = await app.fetch("/api/v1/new-tokens?filter=all&limit=10");
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as { tokens: { mint: string }[]; total: number };
    expect(allBody.total).toBe(2);

    const passedRes = await app.fetch("/api/v1/new-tokens?filter=passed&limit=10");
    expect(passedRes.status).toBe(200);
    const passedBody = (await passedRes.json()) as { tokens: { mint: string }[]; total: number };
    expect(passedBody.total).toBe(1);
    expect(passedBody.tokens[0]?.mint).toBe(GOOD_MINT);

    const badFilter = await app.fetch("/api/v1/new-tokens?filter=invalid");
    expect(badFilter.status).toBe(400);

    const itemRes = await app.fetch(`/api/v1/new-tokens/${GOOD_MINT}`);
    expect(itemRes.status).toBe(200);
    const itemBody = (await itemRes.json()) as {
      token: { symbol: string; gates: { passed: boolean } };
    };
    expect(itemBody.token.symbol).toBe("SAFE");
    expect(itemBody.token.gates.passed).toBe(true);

    const badMint = await app.fetch("/api/v1/new-tokens/not-a-mint");
    expect(badMint.status).toBe(400);

    const missingMint = await app.fetch(`/api/v1/new-tokens/${AUTHORITY}`);
    expect(missingMint.status).toBe(404);
  });

  it("uses enricher holders and fallback liquidityUsd when GeckoTerminal omits liquidity, and fails closed to null", async () => {
    const clock = fixedClock(1_760_000_000_000);
    const payload = sampleGeckoPayload();
    const firstPool = payload.data[0];
    if (firstPool !== undefined) {
      firstPool.attributes.reserve_in_usd = "";
    }

    const enrichedFeed = new NewTokenFeed({
      fetchFn: async () => new Response(JSON.stringify(payload), { status: 200 }),
      clock,
      enricher: async () =>
        new Map([
          [GOOD_MINT, { holders: 1_820, liquidityUsd: 32_500 }],
          [RISKY_MINT, { holders: null, liquidityUsd: 99_999 }],
        ]),
    });
    const ok = await enrichedFeed.list(new AbortController().signal);
    if (!ok.ok) throw new Error("expected ok");
    expect(ok.value[0]?.holders).toBe(1_820);
    expect(ok.value[0]?.liquidityUsd).toBe(32_500);
    // Existing GeckoTerminal liquidityUsd (3000) is preserved over enricher fallback.
    expect(ok.value[1]?.holders).toBeNull();
    expect(ok.value[1]?.liquidityUsd).toBe(3_000);

    // Without enricher (or on enricher error), holders stays null (never synthesized as 0).
    const plainFeed = new NewTokenFeed({
      fetchFn: async () => new Response(JSON.stringify(payload), { status: 200 }),
      clock,
      enricher: async () => {
        throw new Error("boom");
      },
    });
    const fallback = await plainFeed.list(new AbortController().signal);
    if (!fallback.ok) throw new Error("expected ok");
    expect(fallback.value[0]?.holders).toBeNull();
    expect(fallback.value[0]?.liquidityUsd).toBeNull();
  });
});
