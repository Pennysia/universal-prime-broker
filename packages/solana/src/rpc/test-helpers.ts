/** Test-only helpers shared by the rpc tests (imported only from *.test.ts). */
import type { SecretUrl } from "@upb/core/model/runtime";

/** A SecretUrl double that, like the real one, prints only its origin. */
export function testUrl(text = "https://rpc.test/?api-key=SECRET-KEY"): SecretUrl {
  const parsed = new URL(text);
  return {
    reveal: () => new URL(parsed.href),
    origin: parsed.origin,
    toString: () => `${parsed.origin}/***`,
    toJSON: () => `${parsed.origin}/***`,
  };
}
