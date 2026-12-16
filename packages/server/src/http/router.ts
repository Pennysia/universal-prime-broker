/**
 * The request pipeline (design 2.6), in this order and nowhere else: path cap and slash strip →
 * match (404 / 405 + Allow) → CSRF → access → parse (400) → rate limit per client, then global
 * (429) → deadline (504) → handler → JSON with security headers → access log. A crash is a 500 `internal`
 * whose log line names only the error's class and code, never its message.
 */
import { ApiError, type ErrorCode } from "@upb/core/model/errors";
import type { Clock, LogFields, Logger, Secret, Timers } from "@upb/core/model/runtime";
import { clientKey, createTrustedProxyMatcher } from "../infra/client-ip";
import { createGlobalLimiter, type GlobalLimiter, withAdmission } from "../infra/global-limit";
import { crashFields } from "../infra/log";
import {
  type BucketLimit,
  createRateLimiter,
  type RateLimiter,
  rateLimitHeaders,
} from "../infra/rate-limit";
import { internalAuth } from "./auth";
import { isJsonContentType } from "./body";
import { runWithDeadline } from "./deadline";
import { createGeoChecker, geoBlockedResponse } from "./geo";
import { routeTable } from "./match";
import { parseRequest } from "./parse";
import { error, errorCodeOf, errorOf, json, withSecurityHeaders } from "./respond";
import type { AnyRoute, Ctx } from "./types";

export interface RouterOptions {
  routes: readonly AnyRoute[];
  clock: Clock;
  log: Logger;
  timers: Timers;
  random: (n: number) => Uint8Array;
  internalToken: Secret | null;
  trustedProxyHops: number;
  /** Extra reverse-proxy CIDRs allowed to supply X-Forwarded-For alongside loopback. */
  trustedProxyCidrs?: readonly string[];
  /** ISO 3166-1 alpha-2 country codes blocked on quote/order routes behind trusted proxies. */
  geoBlockedCountries?: readonly string[];
  /** When true, responses carry Strict-Transport-Security. */
  production?: boolean;
  /** Early per-client pre-parse throttle (defaults to PRE_PARSE_LIMIT). */
  preLimit?: BucketLimit;
  /** Shared state; created here when not given (tests pass their own to inspect it). */
  limiter?: RateLimiter;
  global?: GlobalLimiter;
}

export interface Conn {
  /** The socket peer address. */
  peer: string;
}

export interface Router {
  fetch(request: Request, conn: Conn): Promise<Response>;
  readonly routes: readonly AnyRoute[];
}

interface Meta {
  route: string;
  requestId: string;
  /** Error code captured from a handler's own error Response before finish() rebuilds it. */
  errorCode?: ErrorCode;
  /** Headers every answer carries (rate-limit fields), errors included. */
  extra: Record<string, string>;
}

/**
 * How long a handler may run on after its route answered (deadline or client gone) before its
 * concurrency slot is freed anyway and http.overrun is logged. Handlers should pass ctx.signal
 * to every upstream call so this never happens.
 */
export const MAX_OVERRUN_MS = 30_000;

/** Route template for the access log when nothing matched. */
export const UNMATCHED = "unmatched";

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function withFields(log: Logger, extra: LogFields): Logger {
  const at =
    (level: keyof Logger): Logger[keyof Logger] =>
    (event, fields) =>
      log[level](event, { ...fields, ...extra });
  return { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
}

/** A handler's own Response, rebuilt so its headers can be completed (some are immutable). */
function finish(response: Response): Response {
  const headers = withSecurityHeaders(new Headers(response.headers));
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** The only routes that may run with no rate limit (design 2.6: "null only for health"). */
export const UNLIMITED_PATHS: ReadonlySet<string> = new Set(["/healthz", "/readyz"]);

/** Early per-IP pre-parse throttle so 404/400/401 floods are stopped before auth or parsing. */
export const PRE_PARSE_LIMIT: BucketLimit = { perMinute: 300, burst: 60 };

const PRE_PARSE_PARTITION = "__pre_parse__";

/** Routes subject to configured country-header geoblocking (spot & perps quote/order execution). */
function isGeoGatedPath(path: string): boolean {
  return (
    path === "/api/v1/quote" ||
    path === "/api/v1/orders" ||
    path.startsWith("/api/v1/orders/") ||
    path === "/api/v1/perps/preview" ||
    path === "/api/v1/perps/preview/stream" ||
    path === "/api/v1/perps/orders" ||
    path.startsWith("/api/v1/perps/orders/")
  );
}

function isPublicCache(response: Response): boolean {
  const cc = response.headers.get("cache-control");
  return cc !== null && /\bpublic\b/i.test(cc);
}

export function createRouter(options: RouterOptions): Router {
  const { clock, log, random, timers, trustedProxyHops } = options;
  const trustedProxy = createTrustedProxyMatcher(options.trustedProxyCidrs);
  const checkGeo = createGeoChecker({
    blockedCountries: options.geoBlockedCountries ?? [],
    trustedProxyHops,
    trustedProxyCidrs: options.trustedProxyCidrs ?? [],
  });
  const production = options.production ?? false;
  const preLimit = options.preLimit ?? PRE_PARSE_LIMIT;
  for (const route of options.routes) {
    if (route.limit === null && !UNLIMITED_PATHS.has(route.path)) {
      throw new RangeError(`route ${route.method} ${route.path}: limit null is only for health`);
    }
  }
  const table = routeTable(options.routes);
  const checkInternal = internalAuth(options.internalToken);
  const limiter = options.limiter ?? createRateLimiter({ clock });
  const global = options.global ?? createGlobalLimiter({ clock });

  async function pipeline(request: Request, conn: Conn, url: URL, meta: Meta): Promise<Response> {
    const found = table.match(request.method, url.pathname);
    const client = clientKey(conn.peer, request.headers, trustedProxyHops, trustedProxy);
    const isHealth = found.kind === "found" && UNLIMITED_PATHS.has(found.route.path);
    if (found.kind === "found") meta.route = found.route.path;
    if (!isHealth) {
      const pre = limiter.take(client, preLimit, PRE_PARSE_PARTITION);
      if (!pre.ok) {
        Object.assign(meta.extra, rateLimitHeaders(pre));
        return errorOf("rate_limited", { scope: "client" });
      }
    }
    if (found.kind === "bad_path") return errorOf("bad_request", { reason: "path" });
    if (found.kind === "not_found") return errorOf("not_found");
    if (found.kind === "method_not_allowed") {
      return errorOf("method_not_allowed", undefined, { allow: found.allow.join(", ") });
    }
    const { route, params } = found;

    if (request.method === "POST" || request.method === "DELETE") {
      if (request.headers.get("sec-fetch-site") === "cross-site") return errorOf("cross_site");
      if (request.method === "POST" && !isJsonContentType(request.headers.get("content-type"))) {
        return errorOf("bad_request", { reason: "content_type" });
      }
    }

    if (route.access === "internal") {
      const denied = checkInternal(request);
      if (denied !== null) return error(denied);
    }

    if (isGeoGatedPath(route.path) && !checkGeo(conn.peer, request.headers).ok) {
      return geoBlockedResponse();
    }

    const parsed = await parseRequest(route, request, url);
    if (!parsed.ok) return error(parsed.error);

    let admission: { release(): void } = { release: () => undefined };
    if (route.limit !== null) {
      const routeKey = `${route.method} ${route.path}`;
      const taken = limiter.take(client, route.limit.perClient, routeKey);
      Object.assign(meta.extra, rateLimitHeaders(taken));
      if (!taken.ok) return errorOf("rate_limited", { scope: "client" });
      if (route.limit.global !== undefined) {
        const admitted = global.admit(routeKey, route.limit.global);
        if (!admitted.ok) {
          meta.extra["retry-after"] = String(admitted.retryAfterS);
          return errorOf("rate_limited", { scope: admitted.reason });
        }
        admission = admitted;
      }
    }

    const result = await withAdmission(
      admission,
      (hold) =>
        runWithDeadline(request.signal, route.deadlineMs, timers, (signal) => {
          const ctx: Ctx = {
            req: request,
            params,
            query: parsed.query,
            body: parsed.body,
            client,
            signal,
            log: withFields(log, { requestId: meta.requestId }),
            now: clock.now(),
          };
          return hold(route.handler(ctx));
        }),
      {
        timers,
        maxOverrunMs: MAX_OVERRUN_MS,
        onOverrun: () => log.warn("http.overrun", { route: route.path, requestId: meta.requestId }),
      },
    );
    if (result instanceof Response) {
      const code = errorCodeOf(result);
      if (code !== null) meta.errorCode = code;
      return finish(result);
    }
    return json(result, 200, route.cache);
  }

  return {
    routes: table.routes,
    async fetch(request, conn) {
      const started = clock.now();
      const meta: Meta = { route: UNMATCHED, requestId: hex(random(8)), extra: {} };
      let response: Response;
      try {
        response = await pipeline(request, conn, new URL(request.url), meta);
      } catch (thrown) {
        if (thrown instanceof ApiError) {
          response = error(thrown);
        } else {
          log.error("http.crash", {
            route: meta.route,
            requestId: meta.requestId,
            ...crashFields(thrown),
          });
          response = errorOf("internal");
        }
      }
      if (production) withSecurityHeaders(response.headers, { production: true });
      const publicCache = isPublicCache(response);
      for (const [name, value] of Object.entries(meta.extra)) {
        if (publicCache && name.startsWith("ratelimit-")) continue;
        response.headers.set(name, value);
      }
      response.headers.set("x-request-id", meta.requestId);
      const errCode = meta.errorCode ?? errorCodeOf(response);
      log.info("http.request", {
        route: meta.route,
        method: request.method.slice(0, 10),
        status: response.status,
        ms: Math.max(0, clock.now() - started),
        requestId: meta.requestId,
        ...(errCode === null ? {} : { errorCode: errCode }),
      });
      return response;
    },
  };
}
