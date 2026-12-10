import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import type { Rpc } from "../types";

export interface RpcOptions {
  url: SecretUrl;
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  timers: Timers;
}

/** The one paced RPC client (solana-read lane). Scaffold stub. */
export function createRpc(_options: RpcOptions): Rpc {
  throw new Error("not_implemented: createRpc");
}
