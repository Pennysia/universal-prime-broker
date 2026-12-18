/**
 * Composition root (design 2.4): wires RPC -> CoinGecko -> providers -> stores -> caches -> MODULES
 * -> extensions -> admin -> router. start() runs sequentially; stop() runs in reverse fault-tolerantly.
 */
import { createCoinGecko } from "@upb/coingecko/client";
import type { CoinGecko } from "@upb/coingecko/types";
import { printConfig } from "@upb/config/parse";
import type { Config } from "@upb/config/schema";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import { createRpc } from "@upb/solana/rpc/client";
import type { Rpc } from "@upb/solana/types";
import { createProviderRegistry } from "@upb/sources/registry";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore, ReportStore, ServiceApis } from "./apis";
import { mountExtensions, observeOrderStore } from "./extensions";
import { type Conn, createRouter } from "./http/router";
import type { AnyRoute } from "./http/types";
import { createCacheFactory } from "./infra/cache";
import { healthRoutes } from "./infra/health";
import { crashFields } from "./infra/log";
import { createRuntimeAdminConfig, type RuntimeAdminConfig } from "./infra/ops/runtime-config";
import { createDurableOrderStore } from "./infra/store/durable-orders";
import { createDurableRateLimiter } from "./infra/store/durable-rate-limit";
import { initRemoteStateSync } from "./infra/store/state-sync";
import { isNotImplemented, unwiredCoinGecko, unwiredProviders, unwiredRpc } from "./infra/unwired";
import type {
  AppModule,
  ModuleContext,
  ModuleId,
  ModuleInstance,
  RandomFn,
  ServiceLookup,
} from "./module";
import { MODULES } from "./modules";
import { createAdminService } from "./services/admin/module";
import { createMetaModule } from "./services/meta/module";
import { createOrdersModule } from "./services/orders/module";
import { createMemoryOrderStore } from "./services/orders/store";
import { createQuoteModule } from "./services/quote/module";
import { createMemoryReportStore } from "./services/report/store";

export interface AppDeps {
  clock: Clock;
  fetch: FetchFn;
  log: Logger;
  /** Order ids, request ids, tip-account choice. */
  random: RandomFn;
  timers: Timers;
}

/** Tests replace whole collaborators here, never with vi.mock. */
export interface AppOverrides {
  rpc?: Rpc;
  coingecko?: CoinGecko;
  providers?: ProviderRegistry;
  orderStore?: OrderStore;
  reportStore?: ReportStore;
  runtimeConfig?: RuntimeAdminConfig;
  modules?: readonly AppModule<ModuleId>[];
}

export interface App {
  fetch(request: Request, conn: Conn): Promise<Response>;
  /** Marks the app draining so /readyz immediately answers 503 before connections close. */
  drain(): void;
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly routes: readonly AnyRoute[];
}

interface Part {
  name: string;
  start?: () => Promise<void> | void;
  stop?: () => Promise<void> | void;
}

/** Calls a factory; a scaffold stub that still throws `not_implemented:` gets the stand-in. */
function wire<T>(log: Logger, part: string, factory: () => T, fallback: () => T): T {
  try {
    return factory();
  } catch (thrown) {
    if (!isNotImplemented(thrown)) throw thrown;
    log.warn("boot.unwired", { part });
    return fallback();
  }
}

function lookup(instances: ReadonlyMap<ModuleId, ModuleInstance<ModuleId>>) {
  let sealed = false;
  const services: ServiceLookup = {
    get<Id extends ModuleId>(id: Id): ServiceApis[Id] {
      if (!sealed) throw new Error(`services.get(${id}) during create(): use it lazily`);
      const instance = instances.get(id);
      if (instance === undefined) throw new Error(`service ${id} is not registered`);
      return instance.api as ServiceApis[Id];
    },
  };
  return {
    seal: () => {
      sealed = true;
    },
    services,
  };
}

export async function createApp(
  config: Config,
  deps: AppDeps,
  overrides: AppOverrides = {},
): Promise<App> {
  const { clock, log, random, timers } = deps;
  log.info("boot.config", printConfig(config));
  const base = { fetch: deps.fetch, clock, log, timers };

  const rpc =
    overrides.rpc ??
    wire(
      log,
      "rpc",
      () =>
        createRpc({
          ...base,
          url: config.solana.rpcUrl,
          fallbackUrl: config.solana.fallbackRpcUrl,
          rpcRps: config.solana.rpcRps,
        }),
      unwiredRpc,
    );
  const coingecko =
    overrides.coingecko ??
    wire(
      log,
      "coingecko",
      () => createCoinGecko({ ...base, key: config.coingecko.key, plan: config.coingecko.plan }),
      () => unwiredCoinGecko(clock),
    );
  const providers =
    overrides.providers ??
    wire(
      log,
      "providers",
      () => createProviderRegistry(config.providers, { clock, timers, rpc }),
      unwiredProviders,
    );
  const { orderStorePath, rateLimitStorePath } = config.extensions.stores;
  const stateSync =
    overrides.orderStore === undefined ? await initRemoteStateSync(config, deps) : null;
  const durableOrders =
    overrides.orderStore === undefined && orderStorePath !== null
      ? createDurableOrderStore(orderStorePath, { clock, log })
      : null;
  const observedOrders = observeOrderStore(
    overrides.orderStore ?? durableOrders ?? createMemoryOrderStore({ clock }),
  );
  const stores = {
    orders: observedOrders.store,
    reports: overrides.reportStore ?? createMemoryReportStore({ clock }),
  };
  const durableLimiter =
    rateLimitStorePath !== null
      ? createDurableRateLimiter(rateLimitStorePath, { clock, timers, log })
      : null;
  const caches = createCacheFactory({ clock, log, timers });

  const runtimeConfig = overrides.runtimeConfig ?? createRuntimeAdminConfig(config, { log });
  const startedAt = clock.now();
  const instances = new Map<ModuleId, ModuleInstance<ModuleId>>();
  const { services, seal } = lookup(instances);
  const ctx: ModuleContext = {
    config,
    clock,
    log,
    random,
    timers,
    rpc,
    coingecko,
    providers,
    cache: caches,
    stores,
    services,
  };
  const modules =
    overrides.modules ??
    MODULES.map((m) =>
      m.id === "meta"
        ? createMetaModule({ runtimeConfig })
        : m.id === "quote"
          ? createQuoteModule({ fetch: deps.fetch, runtimeConfig })
          : m.id === "orders"
            ? createOrdersModule({ fetch: deps.fetch, runtimeConfig })
            : m,
    );
  for (const module of modules) {
    if (instances.has(module.id)) throw new Error(`module ${module.id} is listed twice`);
    instances.set(module.id, module.create(ctx));
  }
  seal();

  const extensions =
    overrides.modules === undefined
      ? mountExtensions({ ...ctx, fetch: deps.fetch, observedOrders, runtimeConfig })
      : null;
  const admin =
    overrides.modules === undefined
      ? createAdminService({
          ...ctx,
          runtimeConfig,
          startedAt,
          orderStore: stores.orders,
          getOrderCounts: () => ({
            totalOrders: observedOrders.totalOrders(),
            activeOrders: stores.orders.inFlight().length,
          }),
          getProviderMetrics: (id) => {
            const { fillCount } = observedOrders.delivery.providerMetrics(id);
            return fillCount > 0 ? { ok: fillCount, errors: 0, avgMs: null } : null;
          },
        })
      : null;

  let draining = false;
  const routes: AnyRoute[] = [
    ...healthRoutes({
      startedAt,
      coingecko,
      rpc,
      caches: () => caches.stats(),
      draining: () => draining,
      providers: () => providers.list().length,
    }),
    ...[...instances.values()].flatMap((instance) => instance.routes),
    ...(extensions?.routes ?? []),
    ...(admin?.routes ?? []),
  ];
  const router = createRouter({
    routes,
    clock,
    log,
    timers,
    random,
    internalToken: config.server.internalToken,
    trustedProxyHops: config.server.trustedProxyHops,
    trustedProxyCidrs: config.server.trustedProxyCidrs,
    geoBlockedCountries: config.server.geoBlockedCountries,
    production: config.production,
    ...(durableLimiter === null ? {} : { limiter: durableLimiter }),
  });

  const parts: Part[] = [
    { name: "coingecko", start: () => coingecko.start(), stop: () => coingecko.stop() },
    { name: "caches", start: () => caches.start(), stop: () => caches.stop() },
    ...(stateSync
      ? [{ name: "state-sync", start: () => stateSync.start(), stop: () => stateSync.stop() }]
      : []),
    ...(durableLimiter
      ? [
          {
            name: "durable-rate-limit",
            start: () => durableLimiter.start(),
            stop: () => durableLimiter.stop(),
          },
        ]
      : []),
    ...(durableOrders ? [{ name: "durable-orders", stop: () => durableOrders.close() }] : []),
    ...(extensions ? [{ name: "extensions", stop: () => extensions.stop() }] : []),
    ...[...instances].map(
      ([id, instance]): Part => ({
        name: `module.${id}`,
        start: () => instance.start?.(),
        stop: () => instance.stop?.(),
      }),
    ),
  ];
  const started: Part[] = [];

  return {
    routes: router.routes,
    fetch: (request, conn) => router.fetch(request, conn),
    drain() {
      draining = true;
    },
    async start() {
      for (const part of parts) {
        if (started.includes(part)) continue;
        await part.start?.();
        started.push(part);
      }
    },
    async stop() {
      for (const part of [...started].reverse()) {
        try {
          await part.stop?.();
        } catch (thrown) {
          log.error("boot.failed", { stage: `stop ${part.name}`, ...crashFields(thrown) });
        }
        started.splice(started.indexOf(part), 1);
      }
    },
  };
}
