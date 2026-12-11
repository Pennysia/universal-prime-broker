/**
 * The route model (design 2.6, lead-owned). The router runs, in order: path cap, slash strip,
 * match, 404/405, CSRF, access, parse, rate limit, deadline, handler, encode, access log.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Logger } from "@upb/core/model/runtime";

/** A parser for one wire type (the contract lane backs these with valibot). */
export interface Schema<T> {
  parse(input: unknown): { ok: true; value: T } | { ok: false; issues: string[] };
}

export type RoutePath = `/api/v1/${string}` | "/healthz" | "/readyz" | `/internal/${string}`;

export interface RouteLimit {
  perClient: { perMinute: number; burst: number };
  global?: { perMinute?: number; perHour?: number; concurrency?: number };
}

export interface Ctx<Q = unknown, B = unknown> {
  req: Request;
  /** Values of ":param" segments. */
  params: Readonly<Record<string, string>>;
  query: Q;
  body: B;
  /** Rate-limit identity: the socket peer, or a trusted forwarded hop (IPv6 keyed by /64). */
  client: string;
  /** Aborts on the route deadline or client disconnect. */
  signal: AbortSignal;
  log: Logger;
  now: UnixMs;
}

export interface Route<Q = unknown, B = unknown, R = unknown> {
  method: "GET" | "POST" | "DELETE";
  /** ":param" segments allowed. */
  path: RoutePath;
  access: "public" | "internal";
  /** null only for health routes. */
  limit: RouteLimit | null;
  query?: Schema<Q>;
  body?: { schema: Schema<B>; maxBytes: number };
  cache: "no-store" | { maxAgeS: number; swrS: number };
  deadlineMs: number;
  /** A value is encoded through the contract; a Response is sent as is. */
  handler(ctx: Ctx<Q, B>): Promise<R | Response>;
}

/** A route with its types erased, as the router table holds it. */
// biome-ignore lint/suspicious/noExplicitAny: the table holds routes of every type.
export type AnyRoute = Route<any, any, any>;
