/**
 * Exact JSON for RPC responses (design 5.2, spike F13). JSON.parse turns integers above 2^53
 * into lossy doubles; a reviver that reads `context.source` recreates them as exact bigints.
 * Safe integers stay numbers (exact either way). On a runtime without source access an unsafe
 * integer becomes the UNSAFE_INTEGER marker, so the caller skips the row with `amount_unsafe`
 * instead of reading a wrong amount.
 */

/** Stands in for an integer that could not be read exactly. Compare by identity. */
export const UNSAFE_INTEGER: Readonly<{ amount_unsafe: true }> = Object.freeze({
  amount_unsafe: true,
});

export type JsonExact = null | boolean | number | bigint | string | JsonExact[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonExact;
}

/** Thrown by readers that meet UNSAFE_INTEGER where they need an amount. */
export class AmountUnsafeError extends Error {
  override readonly name = "AmountUnsafeError";
}

type Reviver = (key: string, value: unknown, context?: { source?: string }) => unknown;

const INTEGER = /^-?(0|[1-9]\d*)$/;

function probeSource(): boolean {
  let seen = false;
  const probe: Reviver = (_key, value, context) => {
    if (context?.source === "9007199254740993") seen = true;
    return value;
  };
  JSON.parse("9007199254740993", probe as Parameters<typeof JSON.parse>[1]);
  return seen;
}

/** A fact about the runtime, read once at load. */
const SOURCE_SUPPORT = probeSource();

/** True when this runtime passes `context.source` to JSON.parse revivers. */
export function jsonSourceAvailable(): boolean {
  return SOURCE_SUPPORT;
}

const exactReviver: Reviver = (_key, value, context) => {
  if (typeof value !== "number" || Number.isSafeInteger(value)) return value;
  const source = context?.source;
  if (source !== undefined && INTEGER.test(source)) return BigInt(source);
  return value;
};

const fallbackReviver: Reviver = (_key, value) =>
  typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)
    ? UNSAFE_INTEGER
    : value;

export interface ParseOptions {
  /** Force the path without source access (tests, and runtimes that lack it). */
  source?: boolean;
}

/**
 * Parses JSON text so that every integer is exact: a safe integer as a number, a larger one as
 * a bigint (or UNSAFE_INTEGER without source access). Floats stay numbers.
 */
export function parseJsonExact(text: string, options: ParseOptions = {}): JsonExact {
  const withSource = options.source ?? jsonSourceAvailable();
  const reviver = withSource ? exactReviver : fallbackReviver;
  return JSON.parse(text, reviver as Parameters<typeof JSON.parse>[1]) as JsonExact;
}

export function isUnsafeInteger(value: unknown): boolean {
  return value === UNSAFE_INTEGER;
}

/**
 * An exact integer from a parsed value: a safe integer number or a bigint. Null for anything
 * else; throws AmountUnsafeError on the marker so no caller can read it as 0.
 */
export function exactInt(value: unknown): bigint | null {
  if (value === UNSAFE_INTEGER) throw new AmountUnsafeError("integer above 2^53 without source");
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  return null;
}
