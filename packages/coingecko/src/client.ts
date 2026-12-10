import type { Clock, FetchFn, Logger, Secret, Timers } from "@upb/core/model/runtime";
import type { CoinGecko } from "./types";

export interface CoinGeckoOptions {
  key: Secret | null;
  plan: "auto" | "demo" | "pro";
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  timers: Timers;
}

/** The one plan-aware CoinGecko client (coingecko lane). Scaffold stub. */
export function createCoinGecko(_options: CoinGeckoOptions): CoinGecko {
  throw new Error("not_implemented: createCoinGecko");
}
