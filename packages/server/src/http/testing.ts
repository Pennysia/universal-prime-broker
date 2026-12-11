/**
 * The route test harness for service lanes: it runs the real router pipeline (match, CSRF,
 * access, parse, limits, deadline, respond, access log) around the routes under test, so a
 * route's test exercises exactly what production runs. Side effects come from the caller:
 * pass `fixedClock()`, `captureLog()` and `fakeTimers(clock)` from @upb/testkit.
 *
 *   const clock = fixedClock();
 *   const app = routeHarness(myRoutes, { clock, log: captureLog(), timers: fakeTimers(clock) });
 *   const response = await app.fetch(jsonPost("/api/v1/orders", { quoteId: "q" }));
 */
import { secret } from "@upb/config/secret";
import type { Clock, Logger, Timers } from "@upb/core/model/runtime";
import { createGlobalLimiter, type GlobalLimiter } from "../infra/global-limit";
import { createRateLimiter, type RateLimiter } from "../infra/rate-limit";
import { createRouter, type Router } from "./router";
import type { AnyRoute } from "./types";

export const TEST_ORIGIN = "http://api.test";
/** The default socket peer: a public address, so per-client limits apply as in production. */
export const TEST_PEER = "198.51.100.10";

export interface HarnessOptions {
  clock: Clock;
  log: Logger;
  timers: Timers;
  /** Plain text, at least 32 characters; unset means internal routes answer 503. */
  internalToken?: string;
  trustedProxyHops?: number;
  trustedProxyCidrs?: readonly string[];
  production?: boolean;
  peer?: string;
  random?: (n: number) => Uint8Array;
}

export interface RouteHarness {
  /** A Request, or a path for a GET on TEST_ORIGIN. */
  fetch(request: Request | string, peer?: string): Promise<Response>;
  router: Router;
  limiter: RateLimiter;
  global: GlobalLimiter;
}

/** Deterministic bytes (1, 2, 3, ...), so request ids are stable in tests. */
function counterRandom(): (n: number) => Uint8Array {
  let next = 0;
  return (n) => Uint8Array.from({ length: n }, () => next++ & 0xff);
}

export function routeHarness(
  routes: AnyRoute | readonly AnyRoute[],
  options: HarnessOptions,
): RouteHarness {
  const limiter = createRateLimiter({ clock: options.clock });
  const global = createGlobalLimiter({ clock: options.clock });
  const router = createRouter({
    routes: Array.isArray(routes) ? routes : [routes as AnyRoute],
    clock: options.clock,
    log: options.log,
    timers: options.timers,
    random: options.random ?? counterRandom(),
    internalToken: options.internalToken === undefined ? null : secret(options.internalToken),
    trustedProxyHops: options.trustedProxyHops ?? 0,
    ...(options.trustedProxyCidrs !== undefined
      ? { trustedProxyCidrs: options.trustedProxyCidrs }
      : {}),
    ...(options.production !== undefined ? { production: options.production } : {}),
    limiter,
    global,
  });
  const defaultPeer = options.peer ?? TEST_PEER;
  return {
    router,
    limiter,
    global,
    fetch: (request, peer = defaultPeer) => {
      const req = typeof request === "string" ? new Request(`${TEST_ORIGIN}${request}`) : request;
      return router.fetch(req, { peer });
    },
  };
}

/** One request through the real pipeline around one route. */
export function runRoute(
  route: AnyRoute,
  request: Request | string,
  options: HarnessOptions,
): Promise<Response> {
  return routeHarness(route, options).fetch(request);
}

/** A same-origin JSON POST, as the web app sends it. */
export function jsonPost(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`${TEST_ORIGIN}${path}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
  });
}

/** The error code of an error response, or null for a success. */
export async function errorCode(response: Response): Promise<string | null> {
  const body = (await response.clone().json()) as { error?: { code?: unknown } };
  return typeof body.error?.code === "string" ? body.error.code : null;
}
