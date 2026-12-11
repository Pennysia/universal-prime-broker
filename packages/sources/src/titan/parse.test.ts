import { readFileSync } from "node:fs";
import { address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { type TakerAccounts, takerAccounts } from "../accounts";
import { parseTitanJson, parseTitanSwap, parseTitanSwapText } from "./parse";

const FIXTURE_URL = new URL("./fixtures/quote-sol-usdc.docs.json", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = wallet("8AdYBZcRixYVacvhGG2PBNruyoWfmagR6aiBUq6qE1nf");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

interface TitanIxJson {
  p: string;
  a: { p: string; s: boolean; w: boolean }[];
  d: string;
}

interface TitanDocJson {
  [key: string]: unknown;
  quotes: {
    Titan: Record<string, unknown> & {
      instructions: TitanIxJson[];
      steps: Record<string, unknown>[];
    };
  };
}

const rawFixture = () => readFileSync(FIXTURE_URL, "utf8");
const parsedFixture = () => parseTitanJson(rawFixture()) as unknown as TitanDocJson;

async function accounts(): Promise<TakerAccounts> {
  const found = await takerAccounts(TAKER, SOL, USDC);
  if (found === null) throw new Error("reviewed mints");
  return found;
}

function swapOf(json: TitanDocJson): TitanIxJson {
  const ix = json.quotes.Titan.instructions[1];
  if (ix === undefined) throw new Error("missing swap ix");
  return ix;
}

function withRoute(
  json: TitanDocJson,
  edit: (route: TitanDocJson["quotes"]["Titan"]) => void,
): TitanDocJson {
  edit(json.quotes.Titan);
  return json;
}

function patchRoute(json: TitanDocJson, patch: Record<string, unknown>): TitanDocJson {
  Object.assign(json.quotes.Titan, patch);
  return json;
}

function readOnlyAccount(json: TitanDocJson, i: number): TitanDocJson {
  const meta = swapOf(json).a[i];
  if (meta !== undefined) meta.w = false;
  return json;
}

function setAccount(json: TitanDocJson, i: number, meta: TitanIxJson["a"][number]): TitanDocJson {
  swapOf(json).a[i] = meta;
  return json;
}

function patchSwapData(json: TitanDocJson, at: number, bytes: number[]): TitanDocJson {
  const ix = swapOf(json);
  const buf = Buffer.from(ix.d, "base64");
  buf.set(bytes, at);
  ix.d = buf.toString("base64");
  return json;
}

function encodeSwapData(
  inAmount: bigint,
  outOrMin: bigint,
  slippageBps: number,
  clientFeeRate = 0,
): string {
  const buf = Buffer.alloc(23);
  buf.writeUInt8(0x2a, 0);
  buf.writeUInt8(0x02, 1);
  buf.writeBigUInt64LE(inAmount, 2);
  buf.writeBigUInt64LE(outOrMin, 10);
  buf.writeUInt16LE(slippageBps, 18);
  buf.writeUInt8(1, 20);
  buf.writeUInt16LE(clientFeeRate, 21);
  return buf.toString("base64");
}

describe("parseTitanSwap", () => {
  it("parses the documented-schema fixture and discards compute budget", async () => {
    const mine = await accounts();
    const parsed = parseTitanSwapText(rawFixture(), request, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    const { build } = parsed;
    expect(build.out).toBe(100_781_959n);
    expect(build.providerMin).toBe(floorAfterSlippage(raw(100_781_959n), 50));
    expect(build.providerMin).toBe(100_278_049n);
    expect(build.route).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(build.routeHash).toMatch(/^[0-9a-f]{16}$/);
    expect(build.lookupTables).toEqual([address("9Re4PV8SstkAFveSuVckncTJakQVS8aT3z8uZvWRY4QA")]);
    expect(build.cuHint).toBe(171_486);
    expect(build.expiresAt).toBeNull();
    expect(build.swap.programAddress).toBe("T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT");
    expect(build.swap.accounts[0]).toEqual({ address: TAKER, role: "ws" });
    expect(build.swap.accounts[3]).toEqual({ address: mine.source, role: "w" });
    expect(build.swap.accounts[4]).toEqual({ address: mine.destination, role: "w" });
  });

  it("reads u64 amounts above 2^53 as exact bigints from JSON source text", async () => {
    const mine = await accounts();
    const bigIn = 9_007_199_254_740_993n;
    const bigOut = 18_446_744_073_709_551_615n;
    const text = rawFixture()
      .replaceAll('"amount": 1000000000', `"amount": ${bigIn}`)
      .replaceAll('"inAmount": 1000000000', `"inAmount": ${bigIn}`)
      .replaceAll('"outAmount": 100781959', `"outAmount": ${bigOut}`)
      .replace("KgIAypo7AAAAAIfPAQYAAAAAMgABAAA=", encodeSwapData(bigIn, bigOut, 50));
    const parsed = parseTitanSwapText(text, { ...request, amount: raw(bigIn) }, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.build.out).toBe(bigOut);
    expect(parsed.build.providerMin).toBe(floorAfterSlippage(raw(bigOut), 50));

    const unsafe = parseTitanSwapText(text, { ...request, amount: raw(bigIn) }, mine, {
      source: false,
    });
    expect(unsafe).toEqual({ ok: false, status: "invalid_response", reason: "amount_unsafe" });
  });

  it("discards allowed compute-budget and System/Token/ATA setup instructions", async () => {
    const json = withRoute(parsedFixture(), (r) => {
      r.instructions.unshift(
        { p: "ComputeBudget111111111111111111111111111111", a: [], d: "A+gDAAAAAAAA" },
        {
          p: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
          a: [{ p: TAKER, s: true, w: true }],
          d: "AQ==",
        },
      );
      r.instructions.push({
        p: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        a: [{ p: TAKER, s: true, w: false }],
        d: "CQ==",
      });
    });
    const parsed = parseTitanSwap(json, request, await accounts());
    expect(parsed.ok).toBe(true);
  });

  const refusals: [string, (json: TitanDocJson) => unknown, string][] = [
    ["a non-object body", () => [], "not_an_object"],
    ["ExactOut swapMode", (j) => ({ ...j, swapMode: "ExactOut" }), "swap_mode"],
    ["a float outAmount", (j) => patchRoute(j, { outAmount: 100.5 }), "amounts"],
    ["a string amount", (j) => ({ ...j, amount: "1000000000" }), "amounts"],
    ["a negative amount", (j) => patchRoute(j, { inAmount: -1 }), "amounts"],
    [
      "a platformFee object",
      (j) => patchRoute(j, { platformFee: { amount: 100, fee_bps: 10 } }),
      "platform_fee",
    ],
    [
      "a zero-valued platformFee object",
      (j) => patchRoute(j, { platformFee: { amount: 0, fee_bps: 0 } }),
      "platform_fee",
    ],
    [
      "a prebuilt transaction",
      (j) => patchRoute(j, { transaction: "AQAAAA==" }),
      "prebuilt_transaction",
    ],
    [
      "no swap instruction",
      (j) =>
        withRoute(j, (r) => {
          r.instructions = r.instructions.slice(0, 1);
        }),
      "missing_swap",
    ],
    [
      "two swap instructions",
      (j) =>
        withRoute(j, (r) => {
          r.instructions.push({ ...swapOf(j) });
        }),
      "multiple_swaps",
    ],
    [
      "RequestHeapFrame compute-budget instruction",
      (j) =>
        withRoute(j, (r) => {
          r.instructions.unshift({
            p: "ComputeBudget111111111111111111111111111111",
            a: [],
            d: "AQAABAA=",
          });
        }),
      "compute_budget",
    ],
    [
      "an unexpected third-party program",
      (j) =>
        withRoute(j, (r) => {
          r.instructions.push({
            p: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
            a: [],
            d: "aGk=",
          });
        }),
      "unexpected_program",
    ],
    ["a non-SwapRouteV3 discriminator", (j) => patchSwapData(j, 0, [0x29]), "swap_instruction"],
    [
      "native-SOL-input SwapRouteV3 flags byte (0x00)",
      (j) => patchSwapData(j, 1, [0x00]),
      "swap_flags",
    ],
    ["an unknown SwapRouteV3 flags byte (0x03)", (j) => patchSwapData(j, 1, [0x03]), "swap_flags"],
    [
      "a separate fee payer / sponsor at accounts[0]",
      (j) => setAccount(j, 0, { p: OTHER, s: false, w: true }),
      "swap_payer",
    ],
    [
      "a sponsor co-signer at accounts[0]",
      (j) => setAccount(j, 0, { p: OTHER, s: true, w: true }),
      "swap_signer",
    ],
    [
      "a non-taker user at accounts[1]",
      (j) => setAccount(j, 1, { p: OTHER, s: false, w: true }),
      "swap_signer",
    ],
    [
      "a non-signing taker at accounts[1]",
      (j) => setAccount(j, 1, { p: TAKER, s: false, w: true }),
      "swap_signer",
    ],
    [
      "an extra signer in a setup instruction",
      (j) =>
        withRoute(j, (r) => {
          r.instructions.unshift({
            p: "11111111111111111111111111111111",
            a: [{ p: OTHER, s: true, w: true }],
            d: "AA==",
          });
        }),
      "swap_signer",
    ],
    [
      "a source account that is not our input ATA",
      (j) => setAccount(j, 3, { p: OTHER, s: false, w: true }),
      "swap_source",
    ],
    ["a read-only source account", (j) => readOnlyAccount(j, 3), "swap_source"],
    [
      "a destination account that is the wallet instead of output ATA",
      (j) => setAccount(j, 4, { p: TAKER, s: false, w: true }),
      "swap_destination",
    ],
    ["a read-only destination account", (j) => readOnlyAccount(j, 4), "swap_destination"],
    ["a mismatched amount in SwapRouteV3 data", (j) => patchSwapData(j, 2, [1]), "swap_amount"],
    [
      "a SwapRouteV3 outOrMin (u64@10) set to 1n",
      (j) => {
        swapOf(j).d = encodeSwapData(request.amount, 1n, request.slippageBps);
        return j;
      },
      "swap_out",
    ],
    [
      "a SwapRouteV3 outOrMin (u64@10) below providerMin by 1",
      (j) => {
        swapOf(j).d = encodeSwapData(request.amount, 100_278_048n, request.slippageBps);
        return j;
      },
      "swap_out",
    ],
    [
      "a mismatched slippage in SwapRouteV3 data",
      (j) => patchSwapData(j, 18, [100, 0]),
      "swap_slippage",
    ],
    [
      "a non-sentinel client fee account at accounts[10]",
      (j) => setAccount(j, 10, { p: OTHER, s: false, w: true }),
      "swap_fee_account",
    ],
    [
      "a non-sentinel positive-slippage fee receiver at accounts[11]",
      (j) => setAccount(j, 11, { p: OTHER, s: false, w: true }),
      "swap_positive_slippage_fee",
    ],
    [
      "fewer than 12 leading SwapRouteV3 accounts",
      (j) => {
        swapOf(j).a = swapOf(j).a.slice(0, 11);
        return j;
      },
      "swap_instruction",
    ],
    [
      "truncated SwapRouteV3 data shorter than 23 bytes",
      (j) => {
        const ix = swapOf(j);
        ix.d = Buffer.from(ix.d, "base64").subarray(0, 22).toString("base64");
        return j;
      },
      "swap_instruction",
    ],
    [
      "a non-zero client fee rate at u16@21",
      (j) => patchSwapData(j, 21, [0xa4, 0x1f]),
      "swap_fee_rate",
    ],
    [
      "an empty steps list (e.g. DART)",
      (j) =>
        withRoute(j, (r) => {
          r.steps = [];
        }),
      "route_plan",
    ],
    [
      "a malformed lookup table address",
      (j) =>
        withRoute(j, (r) => {
          r["addressLookupTables"] = ["bad"];
        }),
      "lookup_tables",
    ],
    [
      "a zero computeUnitsSafe",
      (j) =>
        withRoute(j, (r) => {
          r["computeUnitsSafe"] = 0;
        }),
      "compute_units",
    ],
    [
      "a negative expiresAtMs",
      (j) =>
        withRoute(j, (r) => {
          r["expiresAtMs"] = -5;
        }),
      "expires_at",
    ],
  ];

  it.each(refusals)("refuses %s", async (_label, mutate, reason) => {
    const parsed = parseTitanSwap(mutate(parsedFixture()), request, await accounts());
    expect(parsed).toEqual({ ok: false, status: "invalid_response", reason });
  });

  it("maps missing Titan quote and zero outAmount to no_route", async () => {
    const mine = await accounts();
    const empty = parsedFixture();
    empty.quotes = {} as TitanDocJson["quotes"];
    expect(parseTitanSwap(empty, request, mine)).toEqual({
      ok: false,
      status: "no_route",
      reason: "no_titan_quote",
    });

    const zeroOut = withRoute(parsedFixture(), (r) => {
      r["outAmount"] = 0;
    });
    expect(parseTitanSwap(zeroOut, request, mine)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });
  });

  it.each([
    [5, "TOKEN_PROGRAM"],
    [6, "TOKEN_2022_PROGRAM"],
    [7, "SYSTEM_PROGRAM"],
    [8, "ATA_PROGRAM"],
    [9, "TITAN_PROGRAM sentinel"],
  ])("refuses a rogue program substituted at accounts[%i] (%s)", async (slot) => {
    const json = parsedFixture();
    swapOf(json).a[slot] = { p: OTHER, s: false, w: false };
    expect(parseTitanSwap(json, request, await accounts())).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_programs",
    });
  });

  it("accepts multi-hop SwapRouteV3 instructions with > 64 repeated metas and refuses > 256", async () => {
    const mine = await accounts();
    const multiHop = parsedFixture();
    const extra = { p: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", s: false, w: false };
    while (swapOf(multiHop).a.length < 84) swapOf(multiHop).a.push({ ...extra });
    const parsed = parseTitanSwap(multiHop, request, mine);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.build.swap.accounts).toHaveLength(84);

    const huge = parsedFixture();
    while (swapOf(huge).a.length < 257) swapOf(huge).a.push({ ...extra });
    expect(parseTitanSwap(huge, request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_instruction",
    });
  });

  it("accepts SwapRouteV3 outOrMin equal to providerMin", async () => {
    const json = parsedFixture();
    swapOf(json).d = encodeSwapData(request.amount, 100_278_049n, request.slippageBps);
    expect(parseTitanSwap(json, request, await accounts()).ok).toBe(true);
  });

  it("accepts positive expiresAtMs and refuses zero or unsafe integers", async () => {
    const mine = await accounts();
    const valid = withRoute(parsedFixture(), (r) => {
      r["expiresAtMs"] = 1_800_000_005_000;
    });
    const parsed = parseTitanSwap(valid, request, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.build.expiresAt).toBe(1_800_000_005_000);

    for (const badExpiry of [0, 9_007_199_254_740_992n]) {
      const bad = withRoute(parsedFixture(), (r) => {
        r["expiresAtMs"] = badExpiry;
      });
      expect(parseTitanSwap(bad, request, mine)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "expires_at",
      });
    }
  });

  it("falls back to computeUnits, returns null when absent, and caps cuHint at 1_400_000", async () => {
    const mine = await accounts();
    const cases: [Record<string, unknown>, number | null][] = [
      [{ computeUnitsSafe: null, computeUnits: 85_743 }, 85_743],
      [{ computeUnitsSafe: undefined, computeUnits: undefined }, null],
      [{ computeUnitsSafe: 2_500_000 }, 1_400_000],
    ];
    for (const [patch, expected] of cases) {
      const json = withRoute(parsedFixture(), (r) => Object.assign(r, patch));
      const parsed = parseTitanSwap(json, request, mine);
      if (!parsed.ok) throw new Error(parsed.reason);
      expect(parsed.build.cuHint).toBe(expected);
    }
  });

  it("refuses invalid JSON text", async () => {
    expect(parseTitanSwapText("{not json", request, await accounts())).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "invalid_json",
    });
  });
});
