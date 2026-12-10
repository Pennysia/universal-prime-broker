import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { base58Decode, base58Encode } from "./base58";

describe("base58", () => {
  it("decodes known vectors", () => {
    expect(base58Decode("1")).toEqual(new Uint8Array([0]));
    expect(base58Decode("2g")).toEqual(new Uint8Array([0x61]));
    expect(base58Decode("11111111111111111111111111111111")).toEqual(new Uint8Array(32));
    expect(base58Decode("So11111111111111111111111111111111111111112")?.length).toBe(32);
  });

  it("keeps leading zero bytes as leading ones", () => {
    expect(base58Encode(new Uint8Array([0, 0, 1]))).toBe("112");
    expect(base58Decode("112")).toEqual(new Uint8Array([0, 0, 1]));
  });

  it("refuses characters outside the alphabet, empty and overlong text", () => {
    for (const bad of ["0", "O", "I", "l", "abc+", "", "2".repeat(89)]) {
      expect(base58Decode(bad)).toBeNull();
    }
  });

  it("round-trips any bytes", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        const text = base58Encode(bytes);
        if (text.length === 0) return bytes.length === 0;
        expect(base58Decode(text)).toEqual(bytes);
        return true;
      }),
    );
  });
});
