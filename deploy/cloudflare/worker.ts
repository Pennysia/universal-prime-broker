/**
 * Cloudflare Worker + Container Durable Object fronting Pennysia (Universal Prime Broker)
 * on `https://upb.pennysia.com`.
 *
 * - Serves `/_next/static/*`, `/brand/*`, and public `Cache-Control: public` GET `/api/v1/*`
 *   responses straight from Cloudflare's nearest edge POP (`caches.default`) so first-time
 *   devices download all JS/CSS/fonts/JSON in ~20ms instead of queuing on the origin container.
 * - Routes dynamic SSR, writes, SSE streams, and cache misses to one warm singleton
 *   `UpbContainer` (`standard-1`, 4 GiB RAM) running `@upb/server` + `@upb/web`.
 * - A 10-minute Cron Trigger (`scheduled`) keeps the container warm to avoid 30s cold boots.
 */
import { DurableObject } from "cloudflare:workers";
import {
  handleStateStoreFetch,
  maybeHandleInternalStateRoute,
  type SqlStorageLike,
  type StateDoNamespace,
} from "./state-store";

interface ContainerTcpPort {
  fetch(request: Request | string): Promise<Response>;
}

interface RuntimeContainer {
  readonly running: boolean;
  start(options?: {
    readonly enableInternet?: boolean;
    readonly env?: Record<string, string>;
  }): void;
  monitor(): Promise<void>;
  destroy(error?: unknown): Promise<void>;
  getTcpPort(port: number): ContainerTcpPort;
}

interface ContainerState {
  readonly container?: RuntimeContainer;
  readonly storage: { setAlarm(scheduledTime: number): Promise<void> };
  waitUntil(promise: Promise<unknown>): void;
}

interface WorkerEnv {
  readonly UPB_CONTAINER: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(request: Request): Promise<Response> };
  };
  readonly UPB_STATE?: StateDoNamespace;
  readonly INTERNAL_TOKEN?: unknown;
  readonly [key: string]: unknown;
}

interface WorkerCtx {
  waitUntil(promise: Promise<unknown>): void;
}

interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

const APP_PORT = 3000;
const IDLE_SLEEP_MS = 30 * 60_000;
const ALARM_REFRESH_MS = 60_000;
const STARTUP_ATTEMPTS = 60;
const STARTUP_STEP_MS = 500;
const IMMUTABLE_CC = "public, max-age=31536000, immutable";
const STATIC_CC = "public, max-age=86400, stale-while-revalidate=604800";
const WARMUP_PATHS = [
  "/api/v1/meta",
  "/api/v1/market",
  "/api/v1/market/intelligence",
  "/api/v1/perps/markets",
  "/api/v1/tokens/universe?limit=1000",
] as const;

type EdgeCachePolicy = "immutable" | "static" | "api" | null;

function edgeCachePolicy(request: Request): EdgeCachePolicy {
  if (request.method !== "GET") return null;
  if (request.headers.has("authorization")) return null;
  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("text/event-stream")) return null;

  const { pathname } = new URL(request.url);
  if (pathname.startsWith("/_next/static/")) return "immutable";
  if (
    pathname.startsWith("/brand/") ||
    pathname.startsWith("/tokens/") ||
    pathname === "/icon.svg" ||
    pathname === "/favicon.ico" ||
    pathname === "/manifest.webmanifest"
  ) {
    return "static";
  }
  if (
    pathname.startsWith("/api/v1/") &&
    !pathname.startsWith("/api/v1/admin") &&
    !pathname.startsWith("/api/v1/orders") &&
    !pathname.startsWith("/api/v1/internal") &&
    !pathname.includes("/stream")
  ) {
    return "api";
  }
  return null;
}

function getEdgeCache(): EdgeCache | null {
  const storage = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches;
  return storage?.default ?? null;
}

function isCacheableApiResponse(res: Response): boolean {
  if (res.status !== 200) return false;
  if (res.headers.has("set-cookie")) return false;
  const cc = (res.headers.get("cache-control") ?? "").toLowerCase();
  return cc.includes("public") && !cc.includes("no-store") && !cc.includes("private");
}

function withEdgeHeader(
  res: Response,
  status: "HIT" | "MISS",
  overrideCc?: string,
  stripVary = false,
): Response {
  const headers = new Headers(res.headers);
  headers.set("x-upb-edge-cache", status);
  if (stripVary) headers.delete("vary");
  if (overrideCc !== undefined) {
    headers.set("cache-control", overrideCc);
    headers.delete("set-cookie");
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** Collects every configured string env var / secret bound on the Worker for container startup. */
function collectContainerEnv(env: WorkerEnv): Record<string, string> {
  const out: Record<string, string> = {
    NODE_ENV: "production",
    API_HOST: "127.0.0.1",
    API_PORT: "4020",
    HOSTNAME: "0.0.0.0",
    PORT: String(APP_PORT),
    TRUSTED_PROXY_HOPS: "1",
    TRUSTED_PROXY_CIDRS: "0.0.0.0/0,::/0",
    ORDER_STORE_PATH: "/tmp/upb-state/orders.jsonl",
    ...(typeof env.INTERNAL_TOKEN === "string" && env.INTERNAL_TOKEN.trim().length >= 32
      ? { STATE_SYNC_URL: "https://upb.pennysia.com/_internal/upb-state" }
      : {}),
  };
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== "string" || value.trim() === "") continue;
    // Never forward host-local paths that do not exist inside the container.
    if (
      (key === "ORDER_STORE_PATH" || key === "RATE_LIMIT_STORE_PATH") &&
      !value.startsWith("/tmp/")
    ) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

export class UpbContainer extends DurableObject<WorkerEnv> {
  private readyPromise: Promise<void> | null = null;
  private lastAlarmAt = 0;

  private get container(): RuntimeContainer {
    const c = (this.ctx as unknown as ContainerState).container;
    if (!c) throw new Error("Cloudflare Container binding is missing on UpbContainer DO");
    return c;
  }

  private async ensureReady(): Promise<void> {
    const container = this.container;
    if (container.running && this.readyPromise === null) return;
    if (this.readyPromise !== null) return this.readyPromise;

    this.readyPromise = (async () => {
      if (!container.running) {
        container.start({
          enableInternet: true,
          env: collectContainerEnv(this.env),
        });
      }

      const port = container.getTcpPort(APP_PORT);
      for (let i = 0; i < STARTUP_ATTEMPTS; i += 1) {
        try {
          const probe = await port.fetch("http://container/api/v1/meta");
          await probe.body?.cancel().catch(() => undefined);
          if (probe.status < 500) return;
        } catch {
          // Container still booting API + Next.js.
        }
        await new Promise<void>((resolve) => setTimeout(resolve, STARTUP_STEP_MS));
      }
      throw new Error("Pennysia container did not become ready on port 3000 within 30s");
    })().finally(() => {
      this.readyPromise = null;
    });

    return this.readyPromise;
  }

  override async fetch(request: Request): Promise<Response> {
    const now = Date.now();
    if (now - this.lastAlarmAt >= ALARM_REFRESH_MS) {
      this.lastAlarmAt = now;
      await (this.ctx as unknown as ContainerState).storage.setAlarm(now + IDLE_SLEEP_MS);
    }
    await this.ensureReady();

    const headers = new Headers(request.headers);
    const cfIp = request.headers.get("cf-connecting-ip");
    if (cfIp && !headers.has("x-forwarded-for")) headers.set("x-forwarded-for", cfIp);
    if (!headers.has("x-forwarded-proto")) headers.set("x-forwarded-proto", "https");

    const incoming = new URL(request.url);
    headers.set("x-forwarded-host", incoming.host);
    incoming.protocol = "http:";

    const forwarded = new Request(incoming.toString(), {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? null : request.body,
      redirect: "manual",
    });
    return this.container.getTcpPort(APP_PORT).fetch(forwarded);
  }

  override async alarm(): Promise<void> {
    const c = (this.ctx as unknown as ContainerState).container;
    if (c?.running) {
      await c.destroy().catch(() => undefined);
    }
  }
}

export class UpbStateStore extends DurableObject<WorkerEnv> {
  override async fetch(request: Request): Promise<Response> {
    const sql = (this.ctx as unknown as { readonly storage: { readonly sql: SqlStorageLike } })
      .storage.sql;
    return handleStateStoreFetch(sql, request);
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: WorkerCtx): Promise<Response> {
    const stateRes = await maybeHandleInternalStateRoute(request, env);
    if (stateRes !== null) return stateRes;
    const policy = edgeCachePolicy(request);
    const edgeCache = policy !== null ? getEdgeCache() : null;
    const cacheKey = edgeCache !== null ? new Request(request.url, { method: "GET" }) : null;

    if (edgeCache !== null && cacheKey !== null) {
      const cached = await edgeCache.match(cacheKey);
      if (cached !== undefined) return withEdgeHeader(cached, "HIT");
    }

    const stub = env.UPB_CONTAINER.get(env.UPB_CONTAINER.idFromName("primary"));
    const originRes = await stub.fetch(request);

    if (edgeCache !== null && cacheKey !== null && originRes.status === 200) {
      if (policy === "immutable" || policy === "static") {
        const cc = policy === "immutable" ? IMMUTABLE_CC : STATIC_CC;
        const wrapped = withEdgeHeader(originRes, "MISS", cc);
        ctx.waitUntil(edgeCache.put(cacheKey, wrapped.clone()).catch(() => undefined));
        return wrapped;
      }
      if (policy === "api" && isCacheableApiResponse(originRes)) {
        const wrapped = withEdgeHeader(originRes, "MISS", undefined, true);
        ctx.waitUntil(edgeCache.put(cacheKey, wrapped.clone()).catch(() => undefined));
        return wrapped;
      }
    }

    return originRes;
  },

  async scheduled(_controller: unknown, env: WorkerEnv, ctx: WorkerCtx): Promise<void> {
    const stub = env.UPB_CONTAINER.get(env.UPB_CONTAINER.idFromName("primary"));
    const edgeCache = getEdgeCache();
    const warm = Promise.all(
      WARMUP_PATHS.map(async (path) => {
        const url = `https://upb.pennysia.com${path}`;
        const res = await stub.fetch(new Request(url, { method: "GET" })).catch(() => null);
        if (!res) return;
        if (edgeCache !== null && isCacheableApiResponse(res)) {
          const wrapped = withEdgeHeader(res, "MISS", undefined, true);
          await edgeCache.put(new Request(url, { method: "GET" }), wrapped).catch(() => undefined);
          return;
        }
        await res.body?.cancel().catch(() => undefined);
      }),
    );
    ctx.waitUntil(warm);
  },
};
