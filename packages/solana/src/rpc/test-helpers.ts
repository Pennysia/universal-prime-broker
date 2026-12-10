/**
 * Test-only helpers shared by the rpc tests (imported only from *.test.ts). They take the
 * testkit's doubles as arguments, since non-test files may not import @upb/testkit.
 */
import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import { createCaller, type RpcCaller } from "./batch";
import { createPacer } from "./pace";
import { createTransport } from "./transport";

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

export interface TestDeps {
  clock: Clock;
  timers: Timers;
  log: Logger;
}

/** A real caller (transport + pacer) over a fake fetch. */
export function testCaller(fetch: FetchFn, deps: TestDeps): RpcCaller {
  const transport = createTransport({ url: testUrl(), fetch, ...deps });
  return createCaller({ transport, pacer: createPacer(deps) });
}
