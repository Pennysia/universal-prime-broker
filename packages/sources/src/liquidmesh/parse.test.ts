import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getAddressEncoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessagePriorityFeeLamports,
} from "@solana/kit";
import { lamports, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ADDRESS_LOOKUP_TABLE_PROGRAM,
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import { parseJsonExact } from "@upb/solana/json";
import { LOOKUP_TABLE_META_SIZE } from "@upb/solana/rpc/alt";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { type TakerAccounts, takerAccounts } from "../accounts";
import { decomposeLiquidMeshSwap, parseExactRaw, parseLiquidMeshQuote } from "./parse";
import {
  LIQUIDMESH_ROUTER_PROGRAM,
  LIQUIDMESH_SHARED_ALT,
  LIQUIDMESH_SWAP_DISCRIMINATOR,
  MAX_V0_TRANSACTION_BYTES,
} from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = address("4fYNw3dojWmQ4dXtSGE9epjRGy9pFSx62YypT7avPYvA");
const AUTH = address("6TYDxGmVxkBPBmEfnmLXx6jVff9LknsjRHqdTjVyZmG8");
const EVENT_AUTH = address("275r6rNn5nRKn3ZWPC5fxdi6e42nHEaYTkmUCDxF1uxj");
const POOL = address("3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv");
const ALT_ADDR = address("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
const BLOCKHASH = blockhash("11111111111111111111111111111111");

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const noRpc: Pick<Rpc, "getMultipleAccounts"> = {
  async getMultipleAccounts() {
    throw new Error("unexpected RPC call");
  },
};

function encodeAltAccount(altAddr: Address, entries: readonly Address[]): AccountInfo {
  const data = new Uint8Array(LOOKUP_TABLE_META_SIZE + entries.length * 32);
  const view = new DataView(data.buffer);
  view.setUint32(0, 1, true);
  view.setBigUint64(4, 2n ** 64n - 1n, true);
  view.setBigUint64(12, 100n, true);
  data[21] = 0;
  const enc = getAddressEncoder();
  for (const [i, entry] of entries.entries()) {
    data.set(enc.encode(entry), LOOKUP_TABLE_META_SIZE + i * 32);
  }
  return {
    address: altAddr,
    lamports: lamports(1_000_000n),
    owner: ADDRESS_LOOKUP_TABLE_PROGRAM,
    data,
    executable: false,
    space: BigInt(data.length),
  };
}

function swapData(
  amountIn: bigint,
  expectOut: bigint,
  minReturn: bigint,
  disc?: Uint8Array,
  extraBytes = 0,
) {
  const buf = new Uint8Array(40 + extraBytes);
  buf.set(disc ?? LIQUIDMESH_SWAP_DISCRIMINATOR, 0);
  const dv = new DataView(buf.buffer);
  dv.setBigUint64(8, amountIn, true);
  dv.setBigUint64(16, expectOut, true);
  dv.setBigUint64(24, minReturn, true);
  return buf;
}

async function buildSwapIx(
  overrides: {
    commission?: Address;
    posSlippage?: Address;
    source?: Address;
    destination?: Address;
    sourceRole?: AccountRole;
    extraSigner?: Address;
    disc?: Uint8Array;
    extraDataBytes?: number;
  } = {},
) {
  const accounts = await takerAccounts(TAKER, WSOL, USDC);
  if (accounts === null) throw new Error("accounts");
  return {
    accounts,
    ix: {
      programAddress: LIQUIDMESH_ROUTER_PROGRAM,
      accounts: [
        { address: accounts.taker, role: AccountRole.WRITABLE_SIGNER },
        { address: address(WSOL), role: AccountRole.READONLY },
        { address: address(USDC), role: AccountRole.READONLY },
        { address: AUTH, role: AccountRole.WRITABLE },
        { address: overrides.commission ?? LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
        { address: overrides.posSlippage ?? LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
        { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
        { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
        { address: ATA_PROGRAM, role: AccountRole.READONLY },
        { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
        { address: EVENT_AUTH, role: AccountRole.READONLY },
        { address: LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
        {
          address: overrides.source ?? accounts.source,
          role: overrides.sourceRole ?? AccountRole.WRITABLE,
        },
        { address: overrides.destination ?? accounts.destination, role: AccountRole.WRITABLE },
        { address: POOL, role: AccountRole.WRITABLE },
        ...(overrides.extraSigner
          ? [{ address: overrides.extraSigner, role: AccountRole.READONLY_SIGNER }]
          : []),
      ],
      data: swapData(
        100_000_000n,
        14_820_000n,
        14_745_900n,
        overrides.disc,
        overrides.extraDataBytes,
      ),
    },
  };
}

function compileV0Wire(
  payer: Address,
  instructions: readonly {
    programAddress: Address;
    accounts: readonly { address: Address; role: AccountRole }[];
    data: Uint8Array;
  }[],
): Uint8Array {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(msg)));
}

function encodeTxBase64(wire: Uint8Array): unknown {
  return {
    code: 0,
    msg: "success",
    data: { swapTransaction: Buffer.from(wire).toString("base64") },
  };
}

const decomposeWire = (
  wire: Uint8Array,
  accounts: TakerAccounts,
  rpc: Pick<Rpc, "getMultipleAccounts"> = noRpc,
) => decomposeLiquidMeshSwap(encodeTxBase64(wire), REQ, accounts, raw(14_820_000n), rpc);

describe("parseExactRaw and JSON source bigint precision", () => {
  it("reads u64 integers above 2^53 losslessly from JSON source text", () => {
    const exactJson = parseJsonExact(
      '{"a": 9007199254740993, "b": 18446744073709551615, "c": "18446744073709551615"}',
    ) as Record<string, unknown>;
    expect(parseExactRaw(exactJson["a"])).toBe(9_007_199_254_740_993n);
    expect(parseExactRaw(exactJson["b"])).toBe(18_446_744_073_709_551_615n);
    expect(parseExactRaw(exactJson["c"])).toBe(18_446_744_073_709_551_615n);
  });

  it("refuses unsafe integers without source access, floats, negatives, and > u64 max", () => {
    const noSource = parseJsonExact('{"big": 9007199254740993}', { source: false }) as Record<
      string,
      unknown
    >;
    expect(parseExactRaw(noSource["big"])).toBeNull();
    expect(parseExactRaw(1.5)).toBeNull();
    expect(parseExactRaw(-1)).toBeNull();
    expect(parseExactRaw("18446744073709551616")).toBeNull();
    expect(parseExactRaw("1e9")).toBeNull();
    expect(parseExactRaw(null)).toBeNull();
  });
});

describe("parseLiquidMeshQuote", () => {
  it("parses the documented-schema quote fixture and strips undocumented fields from swapInfo", () => {
    const fixture = structuredClone(
      loadFixture(FIXTURES, "quote-wsol-usdc.constructed.json"),
    ) as Record<string, unknown>;
    (fixture["data"] as Record<string, unknown>)["unexpectedField"] = "drop-me";
    const parsed = parseLiquidMeshQuote(fixture, REQ);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(14_820_000n);
    expect(parsed.quote.providerMin).toBe(14_745_900n);
    expect(parsed.quote.providerImpactPct).toBeNull();
    expect(parsed.quote.route).toEqual([
      { venue: "Raydium CLMM", inMint: WSOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(parsed.quote.swapInfo).not.toHaveProperty("unexpectedField");
    expect(parsed.quote.swapInfo.outputAmount).toBe("14820000");
  });

  it("reads quote amounts > 2^53 as exact bigint from JSON source text", () => {
    const hugeOut = "9007199254740993";
    const text = JSON.stringify(loadFixture(FIXTURES, "quote-wsol-usdc.constructed.json")).replace(
      '"14820000"',
      hugeOut,
    );
    const json = parseJsonExact(text);
    const parsed = parseLiquidMeshQuote(json, REQ);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.out).toBe(9_007_199_254_740_993n);
  });

  it("refuses fee/commission fields on the quote payload", () => {
    for (const [k, v] of [
      ["commission", { commissionRate: 10 }],
      ["commissionRate", 10],
      ["platformFee", "100"],
      ["posSlippage", { rate: 50 }],
    ] as const) {
      const fixture = structuredClone(
        loadFixture(FIXTURES, "quote-wsol-usdc.constructed.json"),
      ) as { data: Record<string, unknown> };
      fixture.data[k] = v;
      const parsed = parseLiquidMeshQuote(fixture, REQ);
      expect(parsed).toEqual({ ok: false, status: "invalid_response", reason: "platform_fee" });
    }
  });
});

describe("decomposeLiquidMeshSwap", () => {
  it("unpacks the constructed v0 swap fixture and discards ComputeBudget", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const json = loadFixture(FIXTURES, "swap-v0-wsol-usdc.constructed.json");
    const result = await decomposeLiquidMeshSwap(json, REQ, accounts, raw(14_820_000n), noRpc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parts.swap.programAddress).toBe(LIQUIDMESH_ROUTER_PROGRAM);
    expect(result.parts.lookupTables).toEqual([]);
    expect(result.parts.providerMin).toBe(14_745_900n);
    expect(result.parts.cuHint).toBeNull();
  });

  it("unpacks the constructed V1 (SIMD-0385) swap fixture, attaches the shared ALT, and refuses V1 trailing bytes", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const json = loadFixture(FIXTURES, "swap-v1-wsol-usdc.constructed.json") as {
      data: { swapTransaction: string };
    };
    const result = await decomposeLiquidMeshSwap(json, REQ, accounts, raw(14_820_000n), noRpc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parts.swap.programAddress).toBe(LIQUIDMESH_ROUTER_PROGRAM);
    expect(result.parts.lookupTables).toEqual([LIQUIDMESH_SHARED_ALT]);
    expect(result.parts.providerMin).toBe(14_745_900n);

    // Appending a trailing byte to V1 wire bytes triggers msgEnd !== tx.messageBytes.length.
    const v1Trailing = new Uint8Array([...Buffer.from(json.data.swapTransaction, "base64"), 0]);
    expect(await decomposeWire(v1Trailing, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transaction",
    });
  });

  it("resolves v0 lookup tables read-only through RPC and fails closed on missing, RPC error, or bad index", async () => {
    const { accounts, ix } = await buildSwapIx();
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(accounts.taker, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
          m,
        ),
      (m) => appendTransactionMessageInstruction(ix, m),
      (m) => compressTransactionMessageUsingAddressLookupTables(m, { [ALT_ADDR]: [POOL, AUTH] }),
    );
    const wire = new Uint8Array(getTransactionEncoder().encode(compileTransaction(msg)));
    const okRpc: Pick<Rpc, "getMultipleAccounts"> = {
      async getMultipleAccounts(addrs) {
        expect(addrs).toEqual([ALT_ADDR]);
        return [encodeAltAccount(ALT_ADDR, [POOL, AUTH])];
      },
    };
    const ok = await decomposeWire(wire, accounts, okRpc);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.parts.lookupTables).toEqual([ALT_ADDR]);

    const missingRpc: Pick<Rpc, "getMultipleAccounts"> = {
      async getMultipleAccounts() {
        return [null];
      },
    };
    expect(await decomposeWire(wire, accounts, missingRpc)).toEqual({
      ok: false,
      status: "unavailable",
      reason: "lookup_table_missing",
    });

    const errorRpc: Pick<Rpc, "getMultipleAccounts"> = {
      async getMultipleAccounts() {
        throw new Error("rpc unavailable");
      },
    };
    expect(await decomposeWire(wire, accounts, errorRpc)).toEqual({
      ok: false,
      status: "unavailable",
      reason: "lookup_table_read",
    });

    // ALT has only 1 entry ([POOL]) while the tx lookup references index 1 (AUTH).
    const shortAltRpc: Pick<Rpc, "getMultipleAccounts"> = {
      async getMultipleAccounts() {
        return [encodeAltAccount(ALT_ADDR, [POOL])];
      },
    };
    expect(await decomposeWire(wire, accounts, shortAltRpc)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "lookup_index",
    });
  });

  it("discards ATA CreateIdempotent and refuses unknown instructions, multi-swap, oversized v0, and trailing bytes", async () => {
    const { accounts, ix } = await buildSwapIx();
    const ataCreate = { programAddress: ATA_PROGRAM, accounts: [], data: new Uint8Array([1]) };
    const goodWire = compileV0Wire(accounts.taker, [ataCreate, ix]);
    expect((await decomposeWire(goodWire, accounts)).ok).toBe(true);

    // Trailing byte refused
    expect(await decomposeWire(new Uint8Array([...goodWire, 0]), accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transaction",
    });

    // v0 transaction exceeding 1,232-byte MTU limit refused
    const baseV0Wire = compileV0Wire(accounts.taker, [ix]);
    const overV0 = await buildSwapIx({
      extraDataBytes: MAX_V0_TRANSACTION_BYTES - baseV0Wire.length + 1,
    });
    const overV0Wire = compileV0Wire(accounts.taker, [overV0.ix]);
    expect(overV0Wire.length).toBeGreaterThan(MAX_V0_TRANSACTION_BYTES);
    expect(await decomposeWire(overV0Wire, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "v0_size",
    });

    // Unknown instruction (System transfer / tip) refused
    const tipIx = {
      programAddress: SYSTEM_PROGRAM,
      accounts: [],
      data: new Uint8Array([2, 0, 0, 0]),
    };
    expect(await decomposeWire(compileV0Wire(accounts.taker, [ix, tipIx]), accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "unexpected_instruction",
    });

    // Second router swap refused
    expect(await decomposeWire(compileV0Wire(accounts.taker, [ix, ix]), accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "second_swap",
    });
  });

  it("refuses fee sponsors, extra signers, legacy tx, fee recipients, and wrong ATAs", async () => {
    const { accounts, ix } = await buildSwapIx();

    // Sponsor as fee payer (v0)
    expect(await decomposeWire(compileV0Wire(OTHER, [ix]), accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transaction",
    });

    // Extra signer on swap instruction (v0)
    const extraSigner = await buildSwapIx({ extraSigner: OTHER });
    expect(await decomposeWire(compileV0Wire(accounts.taker, [extraSigner.ix]), accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "transaction",
    });

    // Non-taker fee payer on V1 with single signer
    const otherOnlyMsg = pipe(
      createTransactionMessage({ version: 1 }),
      (m) => setTransactionMessageFeePayer(OTHER, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
          m,
        ),
      (m) => setTransactionMessageComputeUnitLimit(400_000, m),
      (m) => setTransactionMessagePriorityFeeLamports(1_000n, m),
      (m) =>
        appendTransactionMessageInstruction(
          { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: new Uint8Array([2]) },
          m,
        ),
    );
    const otherOnlyWire = new Uint8Array(
      getTransactionEncoder().encode(compileTransaction(otherOnlyMsg)),
    );
    expect(await decomposeWire(otherOnlyWire, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "signer",
    });

    // Legacy message refused
    const legacyMsg = pipe(
      createTransactionMessage({ version: "legacy" }),
      (m) => setTransactionMessageFeePayer(accounts.taker, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
          m,
        ),
      (m) => appendTransactionMessageInstruction(ix, m),
    );
    const legacyWire = new Uint8Array(
      getTransactionEncoder().encode(compileTransaction(legacyMsg)),
    );
    expect(await decomposeWire(legacyWire, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "message_version",
    });

    // Commission recipient, posSlippage recipient, wrong source/dest ATA, bad discriminator
    for (const [override, expectedReason] of [
      [{ commission: OTHER }, "commission_recipient"],
      [{ posSlippage: OTHER }, "pos_slippage_recipient"],
      [{ source: OTHER }, "swap_source"],
      [{ destination: OTHER }, "swap_destination"],
      [{ sourceRole: AccountRole.READONLY }, "swap_source"],
      [{ disc: new Uint8Array(8).fill(0xaa) }, "swap_discriminator"],
    ] as const) {
      const built = await buildSwapIx(override);
      expect(await decomposeWire(compileV0Wire(accounts.taker, [built.ix]), accounts)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: expectedReason,
      });
    }
  });
});
