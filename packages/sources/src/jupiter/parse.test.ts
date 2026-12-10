import { address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { type TakerAccounts, takerAccounts } from "../accounts";
import { parseJupiterBuild } from "./parse";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

type Json = Record<string, unknown> & {
  swapInstruction: {
    accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
    data: string;
  };
};
const capture = () => loadFixture(FIXTURES, "build-sol-usdc.constructed.json") as Json;

async function accounts(): Promise<TakerAccounts> {
  const found = await takerAccounts(TAKER, SOL, USDC);
  if (found === null) throw new Error("reviewed mints");
  return found;
}

/** The capture's swap data with one u16/u64 field rewritten. */
function patchData(json: Json, at: number, bytes: number[]): Json {
  const data = Buffer.from(json.swapInstruction.data, "base64");
  data.set(bytes, at);
  json.swapInstruction.data = data.toString("base64");
  return json;
}

describe("parseJupiterBuild", () => {
  it("parses the captured route into a quote and one swap instruction", async () => {
    const mine = await accounts();
    expect(mine.source).toBe("8LjUgMjzZuHj8VdyxzkmLLQVmW4C3gd56md1nLd76TNW");
    expect(mine.destination).toBe("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
    const parsed = parseJupiterBuild(capture(), request, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    const { build } = parsed;
    expect(build.out).toBe(5_913_257n);
    expect(build.providerMin).toBe(5_883_691n);
    expect(build.route).toEqual([
      { venue: "BisonFi", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(build.providerImpactPct).toBe(0);
    expect(build.routeHash).toMatch(/^[0-9a-f]{16}$/);
    expect(build.lookupTables).toEqual([address("8BNMiq1CM4g3zZbhbWQHn27631FPAJLGMF2c52y3Vs5i")]);
    expect(build.swap.programAddress).toBe("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
    expect(build.swap.accounts[0]).toEqual({ address: TAKER, role: "rs" });
    expect(build.swap.accounts[2]?.address).toBe(mine.destination);
    expect(build.swap.accounts[7]?.address).toBe(mine.destination);
  });

  it("turns Jupiter's impact fraction into a percent", async () => {
    const json = { ...capture(), priceImpactPct: "0.0123" };
    const parsed = parseJupiterBuild(json, request, await accounts());
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.build.providerImpactPct).toBeCloseTo(1.23, 10);
  });

  it("gives the same route the same hash and another route another", async () => {
    const mine = await accounts();
    const a = parseJupiterBuild(capture(), request, mine);
    const b = parseJupiterBuild(capture(), request, mine);
    const other = capture();
    const step = (other["routePlan"] as { swapInfo: { ammKey: string } }[])[0];
    if (step) step.swapInfo.ammKey = "8BNMiq1CM4g3zZbhbWQHn27631FPAJLGMF2c52y3Vs5i";
    const c = parseJupiterBuild(other, request, mine);
    if (!a.ok || !b.ok || !c.ok) throw new Error("parse");
    expect(a.build.routeHash).toBe(b.build.routeHash);
    expect(c.build.routeHash).not.toBe(a.build.routeHash);
  });

  const cases: [string, (json: Json) => Json, string][] = [
    ["another output mint", (j) => ({ ...j, outputMint: SOL }), "mint_mismatch"],
    ["another amount", (j) => ({ ...j, inAmount: "1" }), "amount_mismatch"],
    ["another slippage", (j) => ({ ...j, slippageBps: 100 }), "slippage_mismatch"],
    [
      "a minimum below our floor",
      (j) => ({ ...j, otherAmountThreshold: "5883689" }),
      "min_below_floor",
    ],
    ["a float amount", (j) => ({ ...j, outAmount: 5913257 }), "amounts"],
    ["ExactOut", (j) => ({ ...j, swapMode: "ExactOut" }), "swap_mode"],
    ["a platform fee in the swap data", (j) => patchData(j, 26, [10, 0]), "platform_fee"],
    ["positive slippage kept", (j) => patchData(j, 28, [1, 0]), "platform_fee"],
    ["another amount in the swap data", (j) => patchData(j, 8, [1]), "swap_amount"],
    ["another quoted out in the swap data", (j) => patchData(j, 16, [1]), "swap_out"],
    ["another slippage in the swap data", (j) => patchData(j, 24, [99, 0]), "swap_slippage"],
    ["a non-route_v2 instruction", (j) => patchData(j, 0, [0xe5, 0x17]), "swap_instruction"],
    [
      "another program",
      (j) => ({ ...j, swapInstruction: { ...j.swapInstruction, programId: SOL } }),
      "swap_program",
    ],
    [
      "a destination that is not ours",
      (j) => {
        j.swapInstruction.accounts[7] = { pubkey: TAKER, isSigner: false, isWritable: true };
        return j;
      },
      "swap_destination",
    ],
    [
      "another source",
      (j) => {
        j.swapInstruction.accounts[1] = { pubkey: TAKER, isSigner: false, isWritable: true };
        return j;
      },
      "swap_source",
    ],
    [
      "a second signer",
      (j) => {
        const meta = j.swapInstruction.accounts[10];
        if (meta) meta.isSigner = true;
        return j;
      },
      "swap_signer",
    ],
    ["a tip instruction", (j) => ({ ...j, tipInstruction: j.swapInstruction }), "tip"],
    ["a v1 build", (j) => ({ ...j, transactionVersion: 1 }), "transaction_version"],
    ["an empty route", (j) => ({ ...j, routePlan: [] }), "route_plan"],
    [
      "a bad table key",
      (j) => ({ ...j, addressesByLookupTableAddress: { x: [] } }),
      "lookup_tables",
    ],
    [
      "no swap instruction",
      (j) => ({ ...j, swapInstruction: null }) as unknown as Json,
      "swap_instruction",
    ],
  ];

  it.each(cases)("refuses %s", async (_, change, reason) => {
    const parsed = parseJupiterBuild(change(capture()), request, await accounts());
    expect(parsed).toMatchObject({ ok: false, status: "invalid_response", reason });
  });

  it("reports a zero output as no route", async () => {
    const json = { ...capture(), outAmount: "0", otherAmountThreshold: "0" };
    expect(parseJupiterBuild(json, request, await accounts())).toMatchObject({
      ok: false,
      status: "no_route",
    });
  });

  it("answers a shared-accounts route as no route, before reading route_v2's fields", async () => {
    const shared = [0xd1, 0x98, 0x53, 0x93, 0x7c, 0xfe, 0xd8, 0xe9];
    // Its data has another layout, so route_v2's fee offsets hold unrelated bytes.
    const json = patchData(patchData(capture(), 0, shared), 26, [7, 1]);
    expect(parseJupiterBuild(json, request, await accounts())).toEqual({
      ok: false,
      status: "no_route",
      reason: "shared_accounts_route",
    });
  });

  it("refuses a body that is not an object", async () => {
    expect(parseJupiterBuild([], request, await accounts())).toMatchObject({ ok: false });
  });
});
