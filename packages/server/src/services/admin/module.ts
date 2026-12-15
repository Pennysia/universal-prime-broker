/**
 * Admin service wiring helper: creates the RuntimeAdminConfig (or uses an injected one)
 * and builds the protected /internal/admin/* route table for the composition root.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import type { Config } from "@upb/config/schema";
import type { AdminIntegrationMetrics, AdminSnapshot } from "@upb/core/contract/admin";
import type { UnixMs } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";
import type { Logger } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore } from "../../apis";
import type { AnyRoute } from "../../http/types";
import { createRuntimeAdminConfig, type RuntimeAdminConfig } from "../../infra/ops/runtime-config";
import { createAdminRoutes } from "./routes";
import { type AdminOrderCounts, buildAdminSnapshot } from "./snapshot";

export interface AdminServiceOptions {
  readonly config: Config;
  readonly startedAt: UnixMs;
  readonly providers: ProviderRegistry;
  readonly rpc: Pick<Rpc, "counters">;
  readonly coingecko: Pick<CoinGecko, "plan" | "counters" | "keyInfo">;
  readonly orderStore?: Pick<OrderStore, "inFlight">;
  readonly getOrderCounts?: () => AdminOrderCounts;
  readonly getProviderMetrics?: (id: ProviderId) => AdminIntegrationMetrics | null;
  readonly runtimeConfig?: RuntimeAdminConfig;
  readonly log?: Logger;
}

export interface AdminService {
  readonly runtimeConfig: RuntimeAdminConfig;
  readonly routes: readonly AnyRoute[];
  readonly snapshot: (now: UnixMs) => AdminSnapshot;
}

export function createAdminService(options: AdminServiceOptions): AdminService {
  const runtimeConfig =
    options.runtimeConfig ??
    createRuntimeAdminConfig(options.config, {
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  const deps = {
    config: options.config,
    runtimeConfig,
    startedAt: options.startedAt,
    providers: options.providers,
    rpc: options.rpc,
    coingecko: options.coingecko,
    ...(options.orderStore === undefined ? {} : { orderStore: options.orderStore }),
    ...(options.getOrderCounts === undefined ? {} : { getOrderCounts: options.getOrderCounts }),
    ...(options.getProviderMetrics === undefined
      ? {}
      : { getProviderMetrics: options.getProviderMetrics }),
  };
  return {
    runtimeConfig,
    routes: createAdminRoutes(deps),
    snapshot: (now) => buildAdminSnapshot(deps, now),
  };
}
