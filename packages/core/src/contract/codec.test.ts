import fc from "fast-check";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CentiBps,
  centiBps,
  type Mint,
  mint,
  type Raw,
  raw,
  U64_MAX,
  type UnixMs,
  unixMs,
} from "../model/amount";
import { base58Encode } from "../model/base58";
import { asSchema, decode, EncodeError, encode, parseWire, toWire } from "./codec";
import { CentiBpsSchema, MintSchema, RawSchema, UnixMsSchema, type WireSchema } from "./primitives";

interface Leg {
  mint: Mint;
  raw: Raw;
}
interface Sample {
  legs: Leg[];
  cost: CentiBps | null;
  at: UnixMs;
  label: string;
  impact: number | null;
}

const LegSchema: WireSchema<Leg> = v.object({ mint: MintSchema, raw: RawSchema });
const SampleSchema: WireSchema<Sample> = v.object({
  legs: v.array(LegSchema),
  cost: v.nullable(CentiBpsSchema),
  at: UnixMsSchema,
  label: v.string(),
  impact: v.nullable(v.number()),
});

const mintArb = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((b) => mint(base58Encode(b)));
const sampleArb: fc.Arbitrary<Sample> = fc.record({
  legs: fc.array(
    fc.record({ mint: mintArb, raw: fc.bigInt({ min: 0n, max: U64_MAX }).map((n) => raw(n)) }),
    { maxLength: 4 },
  ),
  cost: fc.option(
    fc.bigInt({ min: -(10n ** 40n), max: 10n ** 40n }).map((n) => centiBps(n)),
    { nil: null },
  ),
  at: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }).map((n) => unixMs(n)),
  label: fc.string(),
  impact: fc.option(
    fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Object.is(n, -0)),
    { nil: null },
  ),
});

function hasBigint(value: unknown): boolean {
  if (typeof value === "bigint") return true;
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).some(hasBigint);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("encode / decode", () => {
  it("decode(encode(x)) is x", () => {
    fc.assert(
      fc.property(sampleArb, (sample) => {
        const decoded = decode(SampleSchema, encode(SampleSchema, sample));
        expect(decoded).toEqual({ ok: true, value: sample });
      }),
    );
  });

  it("JSON.stringify never receives a bigint", () => {
    const spy = vi.spyOn(JSON, "stringify");
    fc.assert(
      fc.property(sampleArb, (sample) => {
        encode(SampleSchema, sample);
      }),
      { numRuns: 50 },
    );
    expect(spy).toHaveBeenCalled();
    for (const call of spy.mock.calls) expect(hasBigint(call[0])).toBe(false);
  });

  it("writes amounts as decimal strings", () => {
    const text = encode(LegSchema, { mint: mint("1".repeat(32)), raw: raw(U64_MAX) });
    expect(text).toBe(`{"mint":"${"1".repeat(32)}","raw":"18446744073709551615"}`);
  });

  it("refuses to encode a value its schema would refuse", () => {
    const bad = { mint: "not-a-mint", raw: 1n } as unknown as Leg;
    expect(() => encode(LegSchema, bad)).toThrow(EncodeError);
  });

  it("sends only the fields the schema names", () => {
    const leg = { mint: mint("1".repeat(32)), raw: raw(5n) };
    const extra = { ...leg, providerPayload: "SERVER-ONLY", nested: { raw: 1n } } as Leg;
    const text = encode(LegSchema, extra);
    expect(text).toBe(`{"mint":"${"1".repeat(32)}","raw":"5"}`);
    expect(text).not.toContain("SERVER-ONLY");
  });

  it("refuses values JSON would mangle", () => {
    expect(() => toWire({ n: Number.POSITIVE_INFINITY })).toThrow(EncodeError);
    expect(() => toWire({ d: new Date(0) })).toThrow(EncodeError);
    expect(() => toWire({ b: new Uint8Array(1) })).toThrow(EncodeError);
    expect(() => toWire({ f: () => 1 })).toThrow(EncodeError);
    expect(toWire({ a: undefined, b: [1n, null] })).toEqual({ b: ["1", null] });
  });

  it("reports bad JSON and mismatches as issues with paths, never the input", () => {
    expect(decode(LegSchema, "{")).toEqual({ ok: false, issues: ["(root): not JSON"] });
    const result = decode(LegSchema, '{"mint":"x","raw":7}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.startsWith("mint:"))).toBe(true);
      expect(result.issues.some((i) => i.startsWith("raw:"))).toBe(true);
    }
  });

  it("asSchema adapts to the router's parse interface", () => {
    const schema = asSchema(RawSchema);
    expect(schema.parse("5")).toEqual({ ok: true, value: 5n });
    expect(schema.parse("05").ok).toBe(false);
    expect(parseWire(RawSchema, "5")).toEqual(schema.parse("5"));
  });
});
