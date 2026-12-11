import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessagePriorityFeeLamports,
} from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import type { Rpc } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import {
  LIQUIDMESH_ROUTER_PROGRAM,
  LIQUIDMESH_SWAP_DISCRIMINATOR,
  MAX_V1_TRANSACTION_BYTES,
  SWAP_ACCOUNTS,
} from "./program";
import { unpackLiquidMeshTransaction } from "./unpack";

const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const AUTH = address("6TYDxGmVxkBPBmEfnmLXx6jVff9LknsjRHqdTjVyZmG8");
const EVENT_AUTH = address("275r6rNn5nRKn3ZWPC5fxdi6e42nHEaYTkmUCDxF1uxj");
const POOL = address("3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv");
const OTHER = address("4fYNw3dojWmQ4dXtSGE9epjRGy9pFSx62YypT7avPYvA");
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

function syntheticAddress(seed: number): Address {
  const bytes = new Uint8Array(32);
  bytes[0] = 0x42;
  bytes[30] = (seed >> 8) & 0xff;
  bytes[31] = seed & 0xff;
  return getAddressDecoder().decode(bytes);
}

function swapData(extraBytes = 0): Uint8Array {
  const buf = new Uint8Array(40 + extraBytes);
  buf.set(LIQUIDMESH_SWAP_DISCRIMINATOR, 0);
  const dv = new DataView(buf.buffer);
  dv.setBigUint64(8, 100_000_000n, true);
  dv.setBigUint64(16, 14_820_000n, true);
  dv.setBigUint64(24, 14_745_900n, true);
  return buf;
}

async function buildBaseSwapIx(extraDataBytes = 0) {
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
        { address: LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
        { address: LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
        { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
        { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
        { address: ATA_PROGRAM, role: AccountRole.READONLY },
        { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
        { address: EVENT_AUTH, role: AccountRole.READONLY },
        { address: LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
        { address: accounts.source, role: AccountRole.WRITABLE },
        { address: accounts.destination, role: AccountRole.WRITABLE },
        { address: POOL, role: AccountRole.WRITABLE },
      ],
      data: swapData(extraDataBytes),
    },
  };
}

function compileV1Wire(
  payer: Address,
  instructions: readonly {
    programAddress: Address;
    accounts: readonly { address: Address; role: AccountRole }[];
    data: Uint8Array;
  }[],
): Uint8Array {
  const msg = pipe(
    createTransactionMessage({ version: 1 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
        m,
      ),
    (m) => setTransactionMessageComputeUnitLimit(400_000, m),
    (m) => setTransactionMessagePriorityFeeLamports(1_000n, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(msg)));
}

describe("unpackLiquidMeshTransaction V1 (SIMD-0385) hardening", () => {
  it("refuses reserved high bits in V1 configMask (bits 5..31)", async () => {
    const { accounts, ix } = await buildBaseSwapIx();
    const valid = compileV1Wire(accounts.taker, [ix]);
    expect((await unpackLiquidMeshTransaction(valid, REQ, accounts, noRpc)).ok).toBe(true);

    // SIMD-0385 V1 is message-first: byte 0 = 0x81, bytes 1..3 = header, bytes 4..7 = configMask (LE).
    const bit5 = new Uint8Array(valid);
    bit5[4] = (bit5[4] ?? 0) | 0x20;
    expect(await unpackLiquidMeshTransaction(bit5, REQ, accounts, noRpc)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "v1_config_mask",
    });

    const bit31 = new Uint8Array(valid);
    bit31[7] = (bit31[7] ?? 0) | 0x80;
    expect(await unpackLiquidMeshTransaction(bit31, REQ, accounts, noRpc)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "v1_config_mask",
    });
  });

  it("refuses V1 transactions exceeding 4,096 bytes, 64 static accounts, or 64 instructions", async () => {
    const base = await buildBaseSwapIx();
    const baseWire = compileV1Wire(base.accounts.taker, [base.ix]);
    const pad = MAX_V1_TRANSACTION_BYTES - baseWire.length + 1;
    const oversized = await buildBaseSwapIx(pad);
    const oversizedWire = compileV1Wire(oversized.accounts.taker, [oversized.ix]);
    expect(oversizedWire.length).toBe(MAX_V1_TRANSACTION_BYTES + 1);
    expect(
      await unpackLiquidMeshTransaction(oversizedWire, REQ, oversized.accounts, noRpc),
    ).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "v1_size",
    });

    // Decode valid V1 message and re-encode raw wire payloads that exceed 64 accounts or 64 instructions.
    const tx = getTransactionDecoder().decode(baseWire);
    const decoded = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    if (decoded.version !== 1) throw new Error("expected V1");

    const extra = Array.from({ length: 65 - decoded.staticAccounts.length }, (_, i) =>
      syntheticAddress(i + 1),
    );
    const manyAccountsMsg = getCompiledTransactionMessageEncoder().encode({
      ...decoded,
      numStaticAccounts: 65,
      staticAccounts: [...decoded.staticAccounts, ...extra],
      header: {
        ...decoded.header,
        numReadonlyNonSignerAccounts: decoded.header.numReadonlyNonSignerAccounts + extra.length,
      },
    });
    const manyAccountsWire = new Uint8Array(
      getTransactionEncoder().encode({
        messageBytes: manyAccountsMsg as unknown as typeof tx.messageBytes,
        signatures: { [base.accounts.taker]: null },
      }),
    );
    expect(await unpackLiquidMeshTransaction(manyAccountsWire, REQ, base.accounts, noRpc)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "v1_accounts",
    });

    // 64 tiny ComputeBudget instructions + 1 swap = 65 instructions (> 64) while staying <= 4,096 B.
    const withBudget = compileV1Wire(base.accounts.taker, [
      { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: new Uint8Array([2]) },
      base.ix,
    ]);
    const budgetTx = getTransactionDecoder().decode(withBudget);
    const budgetDecoded = getCompiledTransactionMessageDecoder().decode(budgetTx.messageBytes);
    if (budgetDecoded.version !== 1) throw new Error("expected V1");
    const [cbHdr, swapHdr] = budgetDecoded.instructionHeaders;
    const [cbPayload, swapPayload] = budgetDecoded.instructionPayloads;
    if (
      cbHdr === undefined ||
      swapHdr === undefined ||
      cbPayload === undefined ||
      swapPayload === undefined
    ) {
      throw new Error("expected budget + swap instructions");
    }
    const manyIxMsg = getCompiledTransactionMessageEncoder().encode({
      ...budgetDecoded,
      numInstructions: 65,
      instructionHeaders: [...Array.from({ length: 64 }, () => cbHdr), swapHdr],
      instructionPayloads: [...Array.from({ length: 64 }, () => cbPayload), swapPayload],
    });
    const manyIxWire = new Uint8Array(
      getTransactionEncoder().encode({
        messageBytes: manyIxMsg as unknown as typeof budgetTx.messageBytes,
        signatures: { [base.accounts.taker]: null },
      }),
    );
    expect(manyIxWire.length).toBeLessThanOrEqual(MAX_V1_TRANSACTION_BYTES);
    expect(await unpackLiquidMeshTransaction(manyIxWire, REQ, base.accounts, noRpc)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "v1_instructions",
    });
  });

  it("enforces readonly roles on mint, sentinel, and program slots and checks router slot [11]", async () => {
    const base = await buildBaseSwapIx();

    for (const [slot, expectedReason] of [
      [SWAP_ACCOUNTS.inputMint, "swap_mints"],
      [SWAP_ACCOUNTS.outputMint, "swap_mints"],
      [SWAP_ACCOUNTS.inputTokenProgram, "swap_programs"],
      [SWAP_ACCOUNTS.ataProgram, "swap_programs"],
      [SWAP_ACCOUNTS.systemProgram, "swap_programs"],
    ] as const) {
      const metas = base.ix.accounts.map((a, i) =>
        i === slot ? { ...a, role: AccountRole.WRITABLE } : a,
      );
      const wire = compileV1Wire(base.accounts.taker, [{ ...base.ix, accounts: metas }]);
      expect(await unpackLiquidMeshTransaction(wire, REQ, base.accounts, noRpc)).toEqual({
        ok: false,
        status: "invalid_response",
        reason: expectedReason,
      });
    }

    // Slot [11] (routerProgram) must equal LIQUIDMESH_ROUTER_PROGRAM.
    const wrongRouterMetas = base.ix.accounts.map((a, i) =>
      i === SWAP_ACCOUNTS.routerProgram ? { address: OTHER, role: AccountRole.READONLY } : a,
    );
    const wrongRouterWire = compileV1Wire(base.accounts.taker, [
      { ...base.ix, accounts: wrongRouterMetas },
    ]);
    expect(await unpackLiquidMeshTransaction(wrongRouterWire, REQ, base.accounts, noRpc)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_programs",
    });

    // Wire-level header tampering: setting numReadonlyNonSignerAccounts = 0 makes all slots writable.
    const validWire = compileV1Wire(base.accounts.taker, [base.ix]);
    const rawZeroReadonly = new Uint8Array(validWire);
    rawZeroReadonly[3] = 0;
    expect(await unpackLiquidMeshTransaction(rawZeroReadonly, REQ, base.accounts, noRpc)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_mints",
    });

    // Wire-level tampering with only LIQUIDMESH_ROUTER_PROGRAM marked writable (mints stay readonly).
    const tx = getTransactionDecoder().decode(validWire);
    const decoded = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    if (decoded.version !== 1) throw new Error("expected V1");
    const routerIdx = decoded.staticAccounts.indexOf(LIQUIDMESH_ROUTER_PROGRAM);
    const writableRouterAccounts = [
      decoded.staticAccounts[0] as Address,
      LIQUIDMESH_ROUTER_PROGRAM,
      ...decoded.staticAccounts.filter((_a, i) => i !== 0 && i !== routerIdx),
    ];
    const remap = (oldIdx: number) =>
      writableRouterAccounts.indexOf(decoded.staticAccounts[oldIdx] as Address);
    const writableRouterMsg = getCompiledTransactionMessageEncoder().encode({
      ...decoded,
      staticAccounts: writableRouterAccounts,
      header: {
        ...decoded.header,
        numReadonlyNonSignerAccounts: decoded.header.numReadonlyNonSignerAccounts - 1,
      },
      instructionHeaders: decoded.instructionHeaders.map((h) => ({
        ...h,
        programAccountIndex: remap(h.programAccountIndex),
      })),
      instructionPayloads: decoded.instructionPayloads.map((p) => ({
        ...p,
        instructionAccountIndices: p.instructionAccountIndices.map(remap),
      })),
    });
    const writableRouterWire = new Uint8Array(
      getTransactionEncoder().encode({
        messageBytes: writableRouterMsg as unknown as typeof tx.messageBytes,
        signatures: { [base.accounts.taker]: null },
      }),
    );
    expect(
      await unpackLiquidMeshTransaction(writableRouterWire, REQ, base.accounts, noRpc),
    ).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "commission_recipient",
    });
  });
});
