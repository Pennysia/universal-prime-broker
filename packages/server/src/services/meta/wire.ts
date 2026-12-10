import { encode } from "@upb/core/contract/codec";
import type { WireSchema } from "@upb/core/contract/primitives";

/**
 * A value as its wire schema reads it, ready for the router's JSON response. Only what the
 * schema names is sent; a value the schema refuses throws, which the router turns into a 500
 * and never sends.
 */
export function wire<T>(schema: WireSchema<T>, value: T): unknown {
  return JSON.parse(encode(schema, value));
}
