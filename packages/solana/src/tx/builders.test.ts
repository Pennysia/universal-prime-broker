import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SENDER_TIP_ACCOUNTS,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "../constants";
import {
  closeAccount,
  createAtaIdempotent,
  setComputeUnitLimit,
  setComputeUnitPrice,
  syncNative,
  systemTransfer,
  tipTransfer,
  wrapSol,
} from "./builders";

const WALLET = addr(1);
const ATA = addr(2);
const MINT = addr(3);
const TIP = SENDER_TIP_ACCOUNTS[0] ?? addr(9);
const bytes = (data: Uint8Array) => Array.from(data);

describe("compute budget", () => {
  it("SetComputeUnitLimit 600,000 = 02 c0270900", () => {
    const ix = setComputeUnitLimit(600_000);
    expect(ix.programAddress).toBe(COMPUTE_BUDGET_PROGRAM);
    expect(ix.accounts).toEqual([]);
    expect(bytes(ix.data)).toEqual([2, 0xc0, 0x27, 0x09, 0x00]);
  });

  it("SetComputeUnitLimit 1,400,000 = 02 c05c1500", () => {
    expect(bytes(setComputeUnitLimit(1_400_000).data)).toEqual([2, 0xc0, 0x5c, 0x15, 0x00]);
  });

  it.each([0, -1, 1.5, 1_400_001])("refuses limit %d", (units) => {
    expect(() => setComputeUnitLimit(units)).toThrow(RangeError);
  });

  it("SetComputeUnitPrice 1,000 µL = 03 e803000000000000", () => {
    const ix = setComputeUnitPrice(1_000n);
    expect(bytes(ix.data)).toEqual([3, 0xe8, 0x03, 0, 0, 0, 0, 0, 0]);
  });

  it("refuses a negative price", () => {
    expect(() => setComputeUnitPrice(-1n)).toThrow(RangeError);
  });
});

describe("ATA", () => {
  it("CreateIdempotent = 01, payer = owner = wallet", () => {
    const ix = createAtaIdempotent({
      payer: WALLET,
      ata: ATA,
      owner: WALLET,
      mint: MINT,
      tokenProgram: TOKEN_2022_PROGRAM,
    });
    expect(ix.programAddress).toBe(ATA_PROGRAM);
    expect(bytes(ix.data)).toEqual([1]);
    expect(ix.accounts).toEqual([
      { address: WALLET, role: "ws" },
      { address: ATA, role: "w" },
      { address: WALLET, role: "r" },
      { address: MINT, role: "r" },
      { address: SYSTEM_PROGRAM, role: "r" },
      { address: TOKEN_2022_PROGRAM, role: "r" },
    ]);
  });

  it("refuses another token program", () => {
    const input = { payer: WALLET, ata: ATA, owner: WALLET, mint: MINT, tokenProgram: MINT };
    expect(() => createAtaIdempotent(input)).toThrow(RangeError);
  });
});

describe("System and wSOL", () => {
  it("Transfer 5,000 lamports = 02000000 8813000000000000", () => {
    const ix = systemTransfer(WALLET, ATA, 5_000n);
    expect(ix.programAddress).toBe(SYSTEM_PROGRAM);
    expect(bytes(ix.data)).toEqual([2, 0, 0, 0, 0x88, 0x13, 0, 0, 0, 0, 0, 0]);
    expect(ix.accounts).toEqual([
      { address: WALLET, role: "ws" },
      { address: ATA, role: "w" },
    ]);
  });

  it("SyncNative = 11 on the account", () => {
    const ix = syncNative(ATA);
    expect(ix.programAddress).toBe(TOKEN_PROGRAM);
    expect(bytes(ix.data)).toEqual([17]);
    expect(ix.accounts).toEqual([{ address: ATA, role: "w" }]);
  });

  it("wrapSol = transfer then sync", () => {
    const [transfer, sync, ...rest] = wrapSol(WALLET, ATA, 1_000_000_000n);
    expect(rest).toEqual([]);
    expect(bytes(transfer?.data ?? new Uint8Array())).toEqual([
      2, 0, 0, 0, 0x00, 0xca, 0x9a, 0x3b, 0, 0, 0, 0,
    ]);
    expect(sync).toEqual(syncNative(ATA));
    expect(() => wrapSol(WALLET, ATA, 0n)).toThrow(RangeError);
  });

  it("CloseAccount = 09, destination and owner the wallet", () => {
    const ix = closeAccount(ATA, WALLET, WALLET);
    expect(ix.programAddress).toBe(TOKEN_PROGRAM);
    expect(bytes(ix.data)).toEqual([9]);
    expect(ix.accounts).toEqual([
      { address: ATA, role: "w" },
      { address: WALLET, role: "w" },
      { address: WALLET, role: "rs" },
    ]);
    expect(() => closeAccount(ATA, WALLET, WALLET, SYSTEM_PROGRAM)).toThrow(RangeError);
  });
});

describe("tip", () => {
  it("5,000 lamports to a Sender account", () => {
    expect(tipTransfer(WALLET, TIP, 5_000n)).toEqual(systemTransfer(WALLET, TIP, 5_000n));
  });

  it("refuses above 10,000 lamports, zero, or a non-Sender account", () => {
    expect(() => tipTransfer(WALLET, TIP, 10_001n)).toThrow(RangeError);
    expect(() => tipTransfer(WALLET, TIP, 0n)).toThrow(RangeError);
    expect(() => tipTransfer(WALLET, ATA, 5_000n)).toThrow(RangeError);
    expect(tipTransfer(WALLET, TIP, 10_000n).data).toHaveLength(12);
  });
});
