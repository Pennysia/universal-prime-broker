/**
 * The one JSON codec for the wire. `encode` turns every bigint into its decimal string before
 * JSON.stringify sees the value, checks the result against the schema and sends only what the
 * schema read, so the server never sends what the client could not read. `decode` parses JSON text into branded types.
 */
import * as v from "valibot";
import type { WireSchema } from "./primitives";

export type Decoded<T> = { ok: true; value: T } | { ok: false; issues: string[] };

/** The shape the router's `Schema<T>` expects (packages/server/src/http/types.ts). */
export interface ParseSchema<T> {
  parse(input: unknown): Decoded<T>;
}

export class EncodeError extends Error {
  override readonly name = "EncodeError";
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`value does not match its wire schema: ${issues.join("; ")}`);
    this.issues = issues;
  }
}

/** At most this many issues are reported, each short; input values are never echoed. */
const MAX_ISSUES = 10;

function issuesOf(issues: readonly v.BaseIssue<unknown>[]): string[] {
  return issues.slice(0, MAX_ISSUES).map((issue) => {
    const path = v.getDotPath(issue);
    return `${path ?? "(root)"}: ${issue.message}`;
  });
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The wire form of a model value: bigints become decimal strings; plain objects and arrays
 * are copied; undefined properties are dropped. Anything else that JSON would mangle (a
 * non-finite number, a Map, a Date, bytes, a function) throws instead.
 */
export function toWire(value: unknown, path = "(root)"): unknown {
  switch (typeof value) {
    case "bigint":
      return value.toString();
    case "string":
    case "boolean":
      return value;
    case "number":
      if (!Number.isFinite(value)) throw new EncodeError([`${path}: non-finite number`]);
      return value;
    case "object": {
      if (value === null) return null;
      if (Array.isArray(value)) return value.map((item, i) => toWire(item, `${path}.${i}`));
      if (!isPlainObject(value)) throw new EncodeError([`${path}: not a plain object`]);
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        if (item !== undefined) out[key] = toWire(item, `${path}.${key}`);
      }
      return out;
    }
    default:
      throw new EncodeError([`${path}: ${typeof value} has no wire form`]);
  }
}

/** Parses a wire value already out of JSON (or a query object) with `schema`. */
export function parseWire<T>(schema: WireSchema<T>, input: unknown): Decoded<T> {
  const result = v.safeParse(schema, input);
  return result.success
    ? { ok: true, value: result.output }
    : { ok: false, issues: issuesOf(result.issues) };
}

/**
 * JSON text for `value`; throws EncodeError when the value does not match `schema`. What is
 * sent is the schema's output, not the input: a property the schema does not name (a provider
 * payload on a cached offer, a server-only field) is dropped, never sent unchecked.
 */
export function encode<T>(schema: WireSchema<T>, value: T): string {
  const checked = parseWire(schema, toWire(value));
  if (!checked.ok) throw new EncodeError(checked.issues);
  return JSON.stringify(toWire(checked.value));
}

/** Parses JSON text into the model type; bad JSON and schema mismatches are issues. */
export function decode<T>(schema: WireSchema<T>, json: string): Decoded<T> {
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    return { ok: false, issues: ["(root): not JSON"] };
  }
  return parseWire(schema, input);
}

/** Adapts a wire schema to the router's `Schema<T>` interface. */
export function asSchema<T>(schema: WireSchema<T>): ParseSchema<T> {
  return { parse: (input) => parseWire(schema, input) };
}
