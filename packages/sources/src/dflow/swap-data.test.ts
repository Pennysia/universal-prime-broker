import { readFileSync } from "node:fs";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { hexBytes } from "../instruction";
import { DFLOW_SWAP, DFLOW_SWAP2, SWAP_DATA, SWAP2_DATA } from "./program";
import { checkDflowSwapData, DFLOW_FORBIDDEN_ACTIONS, decodeDflowSwapData } from "./swap-data";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

const REQUEST: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};
const OUT = raw(18_500_000n);

function u16le(n: number): Uint8Array {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n, 0);
  return b;
}
function u32le(n: number): Uint8Array {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}
function u64le(n: bigint): Uint8Array {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n, 0);
  return b;
}
function concat(...parts: Uint8Array[]): Uint8Array {
  return Uint8Array.from(Buffer.concat(parts));
}

function whirlpoolAction(amount: bigint, aToB = 1, flags = 1): Uint8Array {
  return concat(Uint8Array.of(0), u64le(amount), Uint8Array.of(aToB, flags));
}

function raydiumAmmAction(amount: bigint, flags = 1): Uint8Array {
  return concat(Uint8Array.of(2), u64le(amount), Uint8Array.of(flags));
}

function recordId2Action(): Uint8Array {
  return concat(Uint8Array.of(38), Uint8Array.of(1, 2, 3, 4));
}

function dynV1Action(candidates: Uint8Array[], amount: bigint, flags = 1): Uint8Array {
  return concat(
    Uint8Array.of(31),
    u32le(candidates.length),
    ...candidates,
    u64le(amount),
    Uint8Array.of(flags),
  );
}

function dynV2Action(candidates: [Uint8Array, bigint | null][], flags = 1): Uint8Array {
  const encoded = candidates.map(([cand, amt]) =>
    amt === null ? concat(cand, Uint8Array.of(0)) : concat(cand, Uint8Array.of(1), u64le(amt)),
  );
  return concat(Uint8Array.of(89), u32le(candidates.length), ...encoded, Uint8Array.of(flags));
}

function buildSwap(
  kind: "swap" | "swap2",
  actions: Uint8Array[],
  tail: { out?: bigint; slippage?: number; platformFee?: number; posSlip?: number } = {},
  extraTrailing: Uint8Array = new Uint8Array(),
): Uint8Array {
  const disc = kind === "swap2" ? DFLOW_SWAP2 : DFLOW_SWAP;
  const tailBytes =
    kind === "swap2"
      ? concat(
          u64le(tail.out ?? OUT),
          u16le(tail.slippage ?? REQUEST.slippageBps),
          u16le(tail.platformFee ?? 0),
          Uint8Array.of(tail.posSlip ?? 0),
        )
      : concat(
          u64le(tail.out ?? OUT),
          u16le(tail.slippage ?? REQUEST.slippageBps),
          u16le(tail.platformFee ?? 0),
        );
  return concat(disc, u32le(actions.length), ...actions, tailBytes, extraTrailing);
}

describe("decodeDflowSwapData & checkDflowSwapData", () => {
  it("decodes and accepts valid swap, swap2, fixture, metadata + swap, and dynamic routes", () => {
    const fixture = JSON.parse(
      readFileSync(new URL("swap-instructions-sol-usdc.constructed.json", FIXTURES), "utf8"),
    ) as { swapInstruction: { data: string } };
    const fixtureBytes = Uint8Array.from(Buffer.from(fixture.swapInstruction.data, "base64"));
    expect(checkDflowSwapData(fixtureBytes, REQUEST, OUT)).toBeNull();

    const swapV1 = buildSwap("swap", [raydiumAmmAction(REQUEST.amount)]);
    expect(swapV1.length).toBe(SWAP_DATA.minLength);
    expect(checkDflowSwapData(swapV1, REQUEST, OUT)).toBeNull();

    const swapV2Min = buildSwap("swap2", [raydiumAmmAction(REQUEST.amount)]);
    expect(swapV2Min.length).toBe(SWAP2_DATA.minLength);
    expect(checkDflowSwapData(swapV2Min, REQUEST, OUT)).toBeNull();

    // Metadata + constraint actions alongside spot swap.
    const withMeta = buildSwap("swap2", [
      concat(Uint8Array.of(37), new Uint8Array(76)), // RecordId
      recordId2Action(),
      concat(Uint8Array.of(48), u32le(1), u64le(OUT)), // SetMinimumLegOutputs
      concat(Uint8Array.of(49), u32le(1), u64le(185_000n), Uint8Array.of(9)), // SetMinimumLegPrices
      concat(Uint8Array.of(61), u16le(10)), // SetMaxUnderconsumptionBps
      whirlpoolAction(REQUEST.amount),
    ]);
    expect(checkDflowSwapData(withMeta, REQUEST, OUT)).toBeNull();

    // DynamicRouteV1 (HumidiFi + Manifest bool + Scorch bool + Whirlpools).
    const dynV1 = buildSwap("swap2", [
      dynV1Action(
        [
          concat(Uint8Array.of(3), u64le(42n)), // HumidiFi
          Uint8Array.of(10, 1), // Manifest(include_global=true)
          Uint8Array.of(12, 0), // Scorch(is_token_2022=false)
          Uint8Array.of(19, 3), // Whirlpools(num_tick_arrays=3)
        ],
        REQUEST.amount,
      ),
    ]);
    expect(checkDflowSwapData(dynV1, REQUEST, OUT)).toBeNull();

    // DynamicRouteV2 with matching candidate amounts.
    const dynV2 = buildSwap("swap2", [
      dynV2Action([
        [Uint8Array.of(4), REQUEST.amount], // SolFiV2
        [Uint8Array.of(17, 2), REQUEST.amount], // Archer
      ]),
    ]);
    expect(checkDflowSwapData(dynV2, REQUEST, OUT)).toBeNull();
  });

  it("validates multi-hop and direct split input amounts against request and route", () => {
    const multiRoute: RouteHop[] = [
      { venue: "Orca Whirlpools", inMint: SOL, outMint: JUP, shareBps: 10_000 },
      { venue: "Raydium AMM", inMint: JUP, outMint: USDC, shareBps: 10_000 },
    ];
    const validMulti = buildSwap("swap2", [
      whirlpoolAction(REQUEST.amount),
      raydiumAmmAction(25_000_000n),
    ]);
    expect(checkDflowSwapData(validMulti, REQUEST, OUT, multiRoute)).toBeNull();

    // Sequential multi-hop whose first hop spends less than request.amount fails.
    const shortMulti = buildSwap("swap2", [
      whirlpoolAction(REQUEST.amount - 1n),
      raydiumAmmAction(25_000_000n),
    ]);
    expect(checkDflowSwapData(shortMulti, REQUEST, OUT, multiRoute)).toBe("swap_amount");

    const splitRoute: RouteHop[] = [
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 6_000 },
      { venue: "Raydium AMM", inMint: SOL, outMint: USDC, shareBps: 4_000 },
    ];
    const validSplit = buildSwap("swap2", [
      whirlpoolAction(60_000_000n),
      raydiumAmmAction(40_000_000n),
    ]);
    expect(checkDflowSwapData(validSplit, REQUEST, OUT, splitRoute)).toBeNull();

    const badSplit = buildSwap("swap2", [
      whirlpoolAction(60_000_000n),
      raydiumAmmAction(30_000_000n),
    ]);
    expect(checkDflowSwapData(badSplit, REQUEST, OUT, splitRoute)).toBe("swap_amount");
  });

  it("refuses trailing-byte decoy spoof that appends clean tail bytes after malicious params", () => {
    const decoyTail = concat(u64le(OUT), u16le(REQUEST.slippageBps), u16le(0), Uint8Array.of(0));
    const spoofed = buildSwap(
      "swap2",
      [whirlpoolAction(REQUEST.amount)],
      { out: 1n, slippage: 10_000, platformFee: 500, posSlip: 100 },
      decoyTail,
    );
    expect(decodeDflowSwapData(spoofed)).toEqual({ ok: false, reason: "swap_data" });
    expect(checkDflowSwapData(spoofed, REQUEST, OUT)).toBe("swap_data");

    // Even a single extra trailing byte is refused.
    const oneExtra = buildSwap("swap2", [whirlpoolAction(REQUEST.amount)], {}, Uint8Array.of(0));
    expect(checkDflowSwapData(oneExtra, REQUEST, OUT)).toBe("swap_data");
  });

  it("refuses hidden TransferFeeV2, WrapSol, SetSponsor, and every other forbidden Action", () => {
    const forbiddenPayloads: [string, Uint8Array][] = [
      ["TransferFee (35)", concat(Uint8Array.of(35), u64le(1_000n))],
      ["TransferFeeWithMint (36)", concat(Uint8Array.of(36), u64le(1_000n))],
      ["OpenPredictionsOrder (43)", concat(Uint8Array.of(43), new Uint8Array(53))],
      ["IncludeAccount (45)", Uint8Array.of(45)],
      ["SetSponsor (50)", Uint8Array.of(50)],
      ["WrapSol (51)", concat(Uint8Array.of(51), u64le(50_000_000n))],
      ["UnwrapSol (52)", Uint8Array.of(52)],
      ["WorldPredictionMarketSwap (57)", concat(Uint8Array.of(57), u32le(0), new Uint8Array(13))],
      ["InitAtaIdempotent (60)", Uint8Array.of(60)],
      ["TransferFeeV2 (63)", concat(Uint8Array.of(63), u64le(50_000n))],
      ["TransferFeeWithMintV2 (64)", concat(Uint8Array.of(64), u64le(50_000n))],
      ["C (77)", concat(Uint8Array.of(77), u64le(1n), u64le(2n))],
      ["SetSponsorIntermediateCloseAuthority (78)", Uint8Array.of(78)],
      ["TransferHookAccounts (84)", concat(Uint8Array.of(84), new Uint8Array(5))],
    ];
    expect(forbiddenPayloads).toHaveLength(DFLOW_FORBIDDEN_ACTIONS.size);

    for (const [label, badAction] of forbiddenPayloads) {
      const ix = buildSwap("swap2", [whirlpoolAction(REQUEST.amount), badAction]);
      expect(checkDflowSwapData(ix, REQUEST, OUT), label).toBe("swap_action_forbidden");
    }
  });

  it("refuses truncated actions, empty/metadata-only actions, invalid bools, and unknown tags", () => {
    // 24-byte swap / 25-byte swap2 with empty actions body fails minLength.
    const emptySwap = concat(
      DFLOW_SWAP,
      u32le(1),
      u64le(OUT),
      u16le(REQUEST.slippageBps),
      u16le(0),
    );
    expect(emptySwap.length).toBe(24);
    expect(checkDflowSwapData(emptySwap, REQUEST, OUT)).toBe("swap_data");

    const emptySwap2 = concat(
      DFLOW_SWAP2,
      u32le(1),
      u64le(OUT),
      u16le(REQUEST.slippageBps),
      u16le(0),
      Uint8Array.of(0),
    );
    expect(emptySwap2.length).toBe(25);
    expect(checkDflowSwapData(emptySwap2, REQUEST, OUT)).toBe("swap_data");

    // Truncated action body (WhirlpoolsSwap missing 1 byte).
    const truncated = buildSwap("swap2", [whirlpoolAction(REQUEST.amount).subarray(0, 10)]);
    expect(checkDflowSwapData(truncated, REQUEST, OUT)).toBe("swap_data");

    // Metadata-only actions (no spot swap action).
    const metaOnly = buildSwap("swap2", [concat(Uint8Array.of(37), new Uint8Array(76))]);
    expect(checkDflowSwapData(metaOnly, REQUEST, OUT)).toBe("swap_actions");

    // Invalid bool byte in WhirlpoolsSwap (a_to_b = 2).
    const badBool = buildSwap("swap2", [whirlpoolAction(REQUEST.amount, 2)]);
    expect(checkDflowSwapData(badBool, REQUEST, OUT)).toBe("swap_data");

    // Unknown Action tag (90).
    const unknownAction = buildSwap("swap2", [
      whirlpoolAction(REQUEST.amount),
      concat(Uint8Array.of(90), new Uint8Array(9)),
    ]);
    expect(checkDflowSwapData(unknownAction, REQUEST, OUT)).toBe("swap_action_unknown");

    // Unknown DynamicRouteV1CandidateAction tag (20) and invalid Option tag (2) in V2.
    const badDynCand = buildSwap("swap2", [dynV1Action([Uint8Array.of(20)], REQUEST.amount)]);
    expect(checkDflowSwapData(badDynCand, REQUEST, OUT)).toBe("swap_data");

    const dynV2MixedNone = buildSwap("swap2", [
      dynV2Action([
        [Uint8Array.of(0), REQUEST.amount],
        [Uint8Array.of(4), null],
      ]),
    ]);
    expect(checkDflowSwapData(dynV2MixedNone, REQUEST, OUT)).toBe("swap_amount");

    // Invalid Option tag (2) in DynamicRouteV2.
    const badDynV2Opt = buildSwap("swap2", [
      concat(Uint8Array.of(89), u32le(1), Uint8Array.of(3), u64le(1n), Uint8Array.of(2, 1)),
    ]);
    expect(checkDflowSwapData(badDynV2Opt, REQUEST, OUT)).toBe("swap_data");

    // Wrong single-leg input amount.
    const wrongAmt = buildSwap("swap2", [whirlpoolAction(REQUEST.amount + 1n)]);
    expect(checkDflowSwapData(wrongAmt, REQUEST, OUT)).toBe("swap_amount");
  });

  it("handles real mainnet swap/swap2 transactions accurately (refusing fee-bearing ones)", () => {
    // Real finalized mainnet tx 2AD5Ban12yUc...: RecordId + SetMinimumLegPrices + 2x DynamicRouteV1
    // with platform_fee_bps = 50.
    const mainnetSplitWithPlatFee = hexBytes(
      "f8c69e91e17587c80400000025b4dd837da28b094ea314b461d60a4576d9f1adfd9e2505bf98358ba086ab701924520a7ba5360d86a0da3731e9ce5feb322aa2272a0d4802ffbdd3cd6d7d9c05033d9f1c0000061bec010000310200000003410f0000000000063174080100000000061f02000000040a01a1c7610000000000011f02000000080c00c0d861000000000001431a9e06000000002c013200",
    );
    const decoded = decodeDflowSwapData(mainnetSplitWithPlatFee);
    expect(decoded).toEqual({
      ok: true,
      decoded: {
        kind: "swap",
        actionCount: 4,
        swapAmounts: [[6_408_097n], [6_412_480n]],
        quotedOutAmount: 111_024_707n,
        slippageBps: 300,
        platformFeeBps: 50,
        positiveSlippageFeeLimitPct: 0,
      },
    });
    expect(
      checkDflowSwapData(
        mainnetSplitWithPlatFee,
        { ...REQUEST, amount: raw(12_820_577n), slippageBps: 300 },
        raw(111_024_707n),
      ),
    ).toBe("platform_fee");

    // Real finalized mainnet tx 3xZDqbdxHyhW...: platform_fee_bps=0 in tail, but hides TransferFee (35) in actions.
    const mainnetHiddenTransferFee = hexBytes(
      "414b3f4ceb5b5b8803000000251eade6204fe0e6c7c4730ee6949ba85c1ff8800f11b5fe4023829cc5bb43e9c9f660847727f6a5b288c08c187b2a2f8de6615da58f964f52e1a01b65d7785f0aae3c9f1c0000a06e7800000023c80500000000000055b1a202000000000002000003d232940100000000da02000005",
    );
    expect(decodeDflowSwapData(mainnetHiddenTransferFee)).toEqual({
      ok: false,
      reason: "swap_action_forbidden",
    });
  });
});
