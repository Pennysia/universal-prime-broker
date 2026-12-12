import { type Address, address } from "@solana/kit";
import { mint, wallet } from "@upb/core/model/amount";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { setComputeUnitLimit } from "@upb/solana/tx/builders";
import { compileV0 } from "@upb/solana/tx/compile";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { Ix, Rpc } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "./accounts";
import { JUPITER_PROGRAM, ROUTE_V2 } from "./jupiter/program";
import { RAYDIUM_RULES } from "./raydium/rules";
import { TITAN_RULES } from "./titan/rules";
import { decodeHexBytes, extractAtomicV0Swap, MAX_V0_TX_BYTES } from "./v0-extract";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const FOREIGN = address("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1");
const TITAN_PROGRAM = TITAN_RULES[0]?.program ?? JUPITER_PROGRAM;
const RAYDIUM_PROGRAM = RAYDIUM_RULES[0]?.program ?? JUPITER_PROGRAM;
const UNKNOWN_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const EMPTY_RPC: Pick<Rpc, "getMultipleAccounts"> = {
  getMultipleAccounts: async () => [],
};

function compileBytes(payer: Address, instructions: readonly Ix[], sigCount = 1): Uint8Array {
  const compiled = compileV0({
    payer,
    instructions,
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: [],
  });
  if (sigCount === 1) return unsignedTransaction(compiled.message);
  const out = new Uint8Array(1 + sigCount * 64 + compiled.message.length);
  out[0] = sigCount;
  out.set(compiled.message, 1 + sigCount * 64);
  return out;
}

function makeSwapIx(program: Address, taker: Address, source: Address, destination: Address): Ix {
  const data = new Uint8Array(16);
  data.set(ROUTE_V2, 0);
  return {
    programAddress: program,
    accounts: [
      { address: taker, role: "ws" },
      { address: source, role: "w" },
      { address: destination, role: "w" },
    ],
    data,
  };
}

describe("decodeHexBytes", () => {
  it("decodes 0x-prefixed, 0X-prefixed, and raw hex within byte bounds", () => {
    expect(decodeHexBytes("0x0102ff", 16)).toEqual(new Uint8Array([1, 2, 255]));
    expect(decodeHexBytes("0XdeadBEEF", 16)).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    expect(decodeHexBytes("aabbcc", 3)).toEqual(new Uint8Array([0xaa, 0xbb, 0xcc]));
  });

  it("rejects empty, odd-length, non-hex, and oversize inputs", () => {
    expect(decodeHexBytes("", 16)).toBeNull();
    expect(decodeHexBytes("0x", 16)).toBeNull();
    expect(decodeHexBytes("0x123", 16)).toBeNull();
    expect(decodeHexBytes("abc", 16)).toBeNull();
    expect(decodeHexBytes("0xzzzz", 16)).toBeNull();
    expect(decodeHexBytes("0x01020304", 3)).toBeNull();
  });
});

describe("extractAtomicV0Swap", () => {
  it("extracts Jupiter, Titan, and Raydium swaps while discarding safe prelude/postlude", async () => {
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");

    const ataCreate: Ix = {
      programAddress: ATA_PROGRAM,
      accounts: [
        { address: acc.taker, role: "ws" },
        { address: acc.destination, role: "w" },
        { address: acc.taker, role: "r" },
        { address: address(USDC), role: "r" },
      ],
      data: new Uint8Array([1]),
    };
    const wrapTransfer: Ix = {
      programAddress: SYSTEM_PROGRAM,
      accounts: [
        { address: acc.taker, role: "ws" },
        { address: acc.source, role: "w" },
      ],
      data: new Uint8Array([2, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0]),
    };
    const syncNative: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [{ address: acc.source, role: "w" }],
      data: new Uint8Array([17]),
    };
    const closeWsol: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: acc.source, role: "w" },
        { address: acc.taker, role: "w" },
        { address: acc.taker, role: "ws" },
      ],
      data: new Uint8Array([9]),
    };

    for (const program of [JUPITER_PROGRAM, TITAN_PROGRAM, RAYDIUM_PROGRAM]) {
      const swapIx = makeSwapIx(program, acc.taker, acc.source, acc.destination);
      const bytes = compileBytes(acc.taker, [
        setComputeUnitLimit(200_000),
        ataCreate,
        wrapTransfer,
        syncNative,
        swapIx,
        closeWsol,
      ]);
      const result = await extractAtomicV0Swap(bytes, acc, EMPTY_RPC);
      expect(result.ok, program).toBe(true);
      if (result.ok) {
        expect(result.extracted.swap.programAddress).toBe(program);
        expect(result.extracted.swap.data).toEqual(swapIx.data);
        expect(result.extracted.lookupTables).toEqual([]);
      }
    }
  });

  it("refuses foreign signers at transaction or instruction level", async () => {
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");

    // Foreign fee payer
    const foreignPayerSwap = makeSwapIx(JUPITER_PROGRAM, FOREIGN, acc.source, acc.destination);
    const foreignPayerTx = compileBytes(FOREIGN, [foreignPayerSwap]);
    expect(await extractAtomicV0Swap(foreignPayerTx, acc, EMPTY_RPC)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "foreign_signer",
    });

    // Additional foreign signer on swap instruction
    const extraSignerSwap: Ix = {
      programAddress: JUPITER_PROGRAM,
      accounts: [
        { address: acc.taker, role: "ws" },
        { address: FOREIGN, role: "rs" },
        { address: acc.source, role: "w" },
      ],
      data: new Uint8Array(ROUTE_V2),
    };
    const extraSignerTx = compileBytes(acc.taker, [extraSignerSwap], 2);
    expect(await extractAtomicV0Swap(extraSignerTx, acc, EMPTY_RPC)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "foreign_signer",
    });
  });

  it("refuses unknown programs, SPL Approve, foreign transfers, and second swaps", async () => {
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");
    const swapIx = makeSwapIx(JUPITER_PROGRAM, acc.taker, acc.source, acc.destination);

    // Unknown program
    const unknownTx = compileBytes(acc.taker, [
      { programAddress: UNKNOWN_PROGRAM, accounts: [], data: new Uint8Array([1, 2, 3]) },
      swapIx,
    ]);
    expect(await extractAtomicV0Swap(unknownTx, acc, EMPTY_RPC)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "unexpected_instruction",
    });

    // SPL Token Approve (tag 4)
    const approveIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: acc.source, role: "w" },
        { address: FOREIGN, role: "r" },
        { address: acc.taker, role: "ws" },
      ],
      data: new Uint8Array([4, 1, 0, 0, 0, 0, 0, 0, 0]),
    };
    expect(
      await extractAtomicV0Swap(compileBytes(acc.taker, [approveIx, swapIx]), acc, EMPTY_RPC),
    ).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "unexpected_instruction",
    });

    // Foreign System transfer
    const foreignTransfer: Ix = {
      programAddress: SYSTEM_PROGRAM,
      accounts: [
        { address: acc.taker, role: "ws" },
        { address: FOREIGN, role: "w" },
      ],
      data: new Uint8Array([2, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0]),
    };
    expect(
      await extractAtomicV0Swap(compileBytes(acc.taker, [foreignTransfer, swapIx]), acc, EMPTY_RPC),
    ).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "unexpected_instruction",
    });

    // Second swap instruction
    const swap2 = makeSwapIx(TITAN_PROGRAM, acc.taker, acc.source, acc.destination);
    expect(
      await extractAtomicV0Swap(compileBytes(acc.taker, [swapIx, swap2]), acc, EMPTY_RPC),
    ).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "second_swap",
    });

    // Missing swap instruction
    expect(
      await extractAtomicV0Swap(
        compileBytes(acc.taker, [setComputeUnitLimit(200_000)]),
        acc,
        EMPTY_RPC,
      ),
    ).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "missing_swap",
    });
  });

  it("refuses empty, oversize, and malformed transaction bytes", async () => {
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");

    expect(await extractAtomicV0Swap(new Uint8Array(0), acc, EMPTY_RPC)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "transaction_encoding",
    });
    expect(
      await extractAtomicV0Swap(new Uint8Array(MAX_V0_TX_BYTES + 1), acc, EMPTY_RPC),
    ).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "transaction_encoding",
    });
    expect(
      await extractAtomicV0Swap(new Uint8Array([0xff, 0x01, 0x02]), acc, EMPTY_RPC),
    ).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "transaction_decode",
    });
  });
});
