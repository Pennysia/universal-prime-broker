/**
 * The request pipeline (design 2.6), in this order and nowhere else: path cap and slash strip →
 * match (404 / 405 + Allow) → CSRF → access → parse (400) → rate limit per client, then global
 * (429) → deadline (504) → handler → JSON with security headers → access log. A crash is a 500 `internal`
 * whose log line names only the error's class and code, never its message.
 */
import { ApiError } from "@upb/core/model/errors";
import type { Clock, LogFields, Logger, Secret, Timers } from "@upb/core/model/runtime";
import { clientKey } from "../infra/client-ip";
import { createGlobalLimiter, type GlobalLimiter, withAdmission } from "../infra/global-limit";
import { crashFields } from "../infra/log";
import { createRateLimiter, type RateLimiter, rateLimitHeaders } from "../infra/rate-limit";
import { internalAuth } from "./auth";
import { isJsonContentType } from "./body";
import { runWithDeadline } from "./deadline";
import { routeTable } from "./match";
import { parseRequest } from "./parse";
import { error, errorOf, json, withSecurityHeaders } from "./respond";
import type { AnyRoute, Ctx } from "./types";

export interface RouterOptions {
  routes: readonly AnyRoute[];
  clock: Clock;
  log: Logger;
  timers: Timers;
  random: (n: number) => Uint8Array;
  internalToken: Secret | null;
  trustedProxyHops: number;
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

export function createRouter(options: RouterOptions): Router {
  const { clock, log, random, timers, trustedProxyHops } = options;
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
    if (found.kind === "bad_path") return errorOf("bad_request", { reason: "path" });
    if (found.kind === "not_found") return errorOf("not_found");
    if (found.kind === "method_not_allowed") {
      return errorOf("method_not_allowed", undefined, { allow: found.allow.join(", ") });
    }
    const { route, params } = found;
    meta.route = route.path;

    if (request.method === "POST") {
      if (request.headers.get("sec-fetch-site") === "cross-site") return errorOf("cross_site");
      if (!isJsonContentType(request.headers.get("content-type"))) {
        return errorOf("bad_request", { reason: "content_type" });
      }
    }

    if (route.access === "internal") {
      const denied = checkInternal(request);
      if (denied !== null) return error(denied);
    }

    const parsed = await parseRequest(route, request, url);
    if (!parsed.ok) return error(parsed.error);

    const client = clientKey(conn.peer, request.headers, trustedProxyHops);
    let admission: { release(): void } = { release: () => undefined };
    if (route.limit !== null) {
      const taken = limiter.take(`${route.method} ${route.path}\n${client}`, route.limit.perClient);
      Object.assign(meta.extra, rateLimitHeaders(taken));
      if (!taken.ok) return errorOf("rate_limited", { scope: "client" });
      if (route.limit.global !== undefined) {
        const admitted = global.admit(`${route.method} ${route.path}`, route.limit.global);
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
        onOverrun: () => log.warn("http.overrun", { route: route.path }),
      },
    );
    return result instanceof Response ? finish(result) : json(result, 200, route.cache);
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
          log.error("http.crash", { route: meta.route, ...crashFields(thrown) });
          response = errorOf("internal");
        }
      }
      for (const [name, value] of Object.entries(meta.extra)) response.headers.set(name, value);
      response.headers.set("x-request-id", meta.requestId);
      log.info("http.request", {
        route: meta.route,
        method: request.method.slice(0, 10),
        status: response.status,
        ms: Math.max(0, clock.now() - started),
        requestId: meta.requestId,
      });
      return response;
    },
  };
}
