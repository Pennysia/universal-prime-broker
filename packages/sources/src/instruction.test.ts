import { describe, expect, it } from "vitest";
import {
  decodeBase64,
  MAX_IX_ACCOUNTS,
  parseIx,
  readU16,
  readU64,
  startsWith,
} from "./instruction";

const PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const KEY = "So11111111111111111111111111111111111111112";
const meta = (isSigner: boolean, isWritable: boolean) => ({ pubkey: KEY, isSigner, isWritable });

describe("parseIx", () => {
  it("maps signer and writable flags to roles", () => {
    const ix = parseIx({
      programId: PROGRAM,
      accounts: [meta(true, true), meta(true, false), meta(false, true), meta(false, false)],
      data: "AQID",
    });
    expect(ix?.accounts.map((a) => a.role)).toEqual(["ws", "rs", "w", "r"]);
    expect(ix?.data).toEqual(new Uint8Array([1, 2, 3]));
  });

  it.each([
    ["a bad program", { programId: "x", accounts: [], data: "" }],
    [
      "a bad key",
      { programId: PROGRAM, accounts: [{ ...meta(false, false), pubkey: "1" }], data: "" },
    ],
    [
      "a string flag",
      { programId: PROGRAM, accounts: [{ ...meta(false, false), isSigner: "no" }], data: "" },
    ],
    ["non-canonical base64", { programId: PROGRAM, accounts: [], data: "AQI" }],
    ["url-safe base64", { programId: PROGRAM, accounts: [], data: "-_-_" }],
    [
      "too many accounts",
      {
        programId: PROGRAM,
        accounts: Array(MAX_IX_ACCOUNTS + 1).fill(meta(false, false)),
        data: "",
      },
    ],
    ["no accounts list", { programId: PROGRAM, data: "" }],
    ["an array", []],
  ])("refuses %s", (_, value) => {
    expect(parseIx(value)).toBeNull();
  });

  it("caps data at a transaction's size", () => {
    expect(decodeBase64(Buffer.alloc(1_233).toString("base64"))).toBeNull();
    expect(decodeBase64(Buffer.alloc(1_232).toString("base64"))?.length).toBe(1_232);
  });

  it("reads little-endian integers and prefixes in range only", () => {
    const data = new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 2, 0]);
    expect(readU64(data, 0)).toBe(1n);
    expect(readU16(data, 8)).toBe(2);
    expect(readU64(data, 3)).toBeNull();
    expect(readU16(data, 9)).toBeNull();
    expect(startsWith(data, new Uint8Array([1, 0]))).toBe(true);
    expect(startsWith(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false);
  });
});
