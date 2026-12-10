/**
 * Service modules (design 2.4, lead-owned). createApp builds: logger → RPC → CoinGecko →
 * providers → stores → MODULES → router; stop() runs in reverse. A module's create() is pure
 * wiring with no I/O; it reaches other services only through ctx.services after all create().
 */

import type { CoinGecko } from "@upb/coingecko/types";
import type { Config } from "@upb/config/schema";
import type { Clock, Logger, Timers } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore, ReportStore, ServiceApis } from "./apis";
import type { AnyRoute } from "./http/types";

export type ModuleId = keyof ServiceApis;

export type RandomFn = (n: number) => Uint8Array;

export interface SwrCache<V> {
  /** Fresh hit, stale hit with a background refresh, or one shared load (single flight). */
  get(key: string, load: (signal: AbortSignal) => Promise<V>): Promise<V>;
  peek(key: string): V | undefined;
  delete(key: string): void;
}

export interface SwrCacheFactory {
  create<V>(
    name: string,
    options: { freshMs: number; staleMs: number; maxEntries: number },
  ): SwrCache<V>;
}

export interface ServiceLookup {
  get<Id extends ModuleId>(id: Id): ServiceApis[Id];
}

export interface ModuleContext {
  config: Config;
  clock: Clock;
  log: Logger;
  random: RandomFn;
  timers: Timers;
  rpc: Rpc;
  coingecko: CoinGecko;
  providers: ProviderRegistry;
  cache: SwrCacheFactory;
  stores: { orders: OrderStore; reports: ReportStore };
  /** Lazy: use inside handlers or start(), never during create(). */
  services: ServiceLookup;
}

export interface ModuleInstance<Id extends ModuleId> {
  routes: readonly AnyRoute[];
  api: ServiceApis[Id];
  start?(): Promise<void>;
  stop?(): Promise<void>;
}

export interface AppModule<Id extends ModuleId = ModuleId> {
  id: Id;
  create(ctx: ModuleContext): ModuleInstance<Id>;
}

/** Each lane's stub API method throws this until the lane implements it. */
export function notImplemented(what: string): never {
  throw new Error(`not_implemented: ${what}`);
}
