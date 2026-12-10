import { describe, expect, it } from "vitest";
import {
  AmountUnsafeError,
  exactInt,
  isUnsafeInteger,
  jsonSourceAvailable,
  parseJsonExact,
  UNSAFE_INTEGER,
} from "./json";

const TEXT =
  '{"lamports":18446744073709551615,"slot":350000000,"fee":5000,"ui":1.5,"neg":-9007199254740993,"list":[9007199254740993,1]}';

describe("parseJsonExact", () => {
  it("has source access on this Node", () => {
    expect(jsonSourceAvailable()).toBe(true);
  });

  it("reads integers above 2^53 as exact bigints and keeps safe ones as numbers", () => {
    const parsed = parseJsonExact(TEXT) as Record<string, unknown>;
    expect(parsed["lamports"]).toBe(18446744073709551615n);
    expect(parsed["neg"]).toBe(-9007199254740993n);
    expect(parsed["list"]).toEqual([9007199254740993n, 1]);
    expect(parsed["slot"]).toBe(350000000);
    expect(parsed["ui"]).toBe(1.5);
    expect(exactInt(parsed["lamports"])).toBe(2n ** 64n - 1n);
    expect(exactInt(parsed["fee"])).toBe(5000n);
    expect(exactInt(parsed["ui"])).toBeNull();
    expect(exactInt("5000")).toBeNull();
  });

  it("marks unsafe integers when the runtime gives no source", () => {
    const parsed = parseJsonExact(TEXT, { source: false }) as Record<string, unknown>;
    expect(parsed["lamports"]).toBe(UNSAFE_INTEGER);
    expect(isUnsafeInteger(parsed["neg"])).toBe(true);
    expect(parsed["list"]).toEqual([UNSAFE_INTEGER, 1]);
    expect(parsed["fee"]).toBe(5000);
    expect(parsed["ui"]).toBe(1.5);
    expect(() => exactInt(parsed["lamports"])).toThrow(AmountUnsafeError);
  });

  it("never turns a float into a bigint", () => {
    expect(parseJsonExact("1e30")).toBe(1e30);
    expect(parseJsonExact("12345678901234567890.5")).toBeTypeOf("number");
  });
});
