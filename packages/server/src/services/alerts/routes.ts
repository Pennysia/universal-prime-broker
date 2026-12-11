/**
 * Web Push Price Alerts HTTP routes (`access: "public"`):
 * - GET    /api/v1/alerts/vapid     — public VAPID key or `{ enabled: false }`
 * - POST   /api/v1/alerts           — register subscription + alert (SSRF & key checked)
 * - GET    /api/v1/alerts?endpoint= — list active alerts for that subscription
 * - DELETE /api/v1/alerts/:id       — delete an alert authenticated by matching endpoint
 */
import { plainDecimalFromNumber, priceE18FromDecimal } from "@upb/core/decimal";
import { isAddress, type Mint, type PriceE18, mint as toMint } from "@upb/core/model/amount";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import { type AlertDirection, type AlertStore, toAlertView } from "./store";
import { type VapidConfig, validatePushEndpoint, validatePushKeys } from "./vapid";

export const VAPID_PATH = "/api/v1/alerts/vapid";
export const ALERTS_PATH = "/api/v1/alerts";
export const ALERT_ITEM_PATH = "/api/v1/alerts/:id";

const MAX_BODY_BYTES = 4_096;
const SYMBOL_RE = /^[A-Za-z0-9$._-]{1,16}$/;
const ALERT_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

export interface AlertRouteDeps {
  readonly store: AlertStore;
  /** null disables alert creation (fail closed) and makes /vapid answer `{ enabled: false }`. */
  readonly vapid: VapidConfig | null;
}

interface CreateAlertBody {
  readonly mint: Mint;
  readonly symbol: string;
  readonly direction: AlertDirection;
  readonly targetPriceE18: PriceE18;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

interface EndpointQuery {
  readonly endpoint: string;
}

function asRecord(input: unknown): Record<string, unknown> | null {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}

function parsePriceInput(raw: unknown): PriceE18 | null {
  const text =
    typeof raw === "string"
      ? raw.trim()
      : typeof raw === "number"
        ? plainDecimalFromNumber(raw)
        : null;
  if (text === null) return null;
  const parsed = priceE18FromDecimal(text);
  return parsed.ok ? parsed.value : null;
}

function extractSubscription(
  obj: Record<string, unknown>,
): { endpoint: string; p256dh: string; auth: string } | null {
  const nested = asRecord(obj["subscription"]);
  const nestedKeys = asRecord(nested?.["keys"]);
  const endpoint = nested !== null ? nested["endpoint"] : obj["endpoint"];
  const p256dh = nestedKeys !== null ? nestedKeys["p256dh"] : obj["p256dh"];
  const auth = nestedKeys !== null ? nestedKeys["auth"] : obj["auth"];
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") {
    return null;
  }
  return { endpoint, p256dh, auth };
}

const CreateAlertSchema: Schema<CreateAlertBody> = {
  parse(input) {
    const obj = asRecord(input);
    if (obj === null) return { ok: false, issues: ["body must be an object"] };

    const rawMint = obj["mint"];
    if (typeof rawMint !== "string" || !isAddress(rawMint)) {
      return { ok: false, issues: ["mint must be a valid Solana address"] };
    }
    const symbol = obj["symbol"];
    if (typeof symbol !== "string" || !SYMBOL_RE.test(symbol)) {
      return { ok: false, issues: ["symbol must be 1-16 printable characters"] };
    }
    const direction = obj["direction"];
    if (direction !== "above" && direction !== "below") {
      return { ok: false, issues: ["direction must be 'above' or 'below'"] };
    }
    const targetPriceE18 = parsePriceInput(obj["targetPriceUsd"]);
    if (targetPriceE18 === null) {
      return { ok: false, issues: ["targetPriceUsd must be a positive decimal price"] };
    }
    const sub = extractSubscription(obj);
    if (sub === null) {
      return { ok: false, issues: ["endpoint, p256dh, and auth are required"] };
    }
    const endpointCheck = validatePushEndpoint(sub.endpoint);
    if (!endpointCheck.ok) {
      return { ok: false, issues: [`invalid endpoint: ${endpointCheck.reason}`] };
    }
    const keysCheck = validatePushKeys(sub.p256dh, sub.auth);
    if (!keysCheck.ok) {
      return { ok: false, issues: [`invalid push keys: ${keysCheck.reason}`] };
    }

    return {
      ok: true,
      value: {
        mint: toMint(rawMint),
        symbol,
        direction,
        targetPriceE18,
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
    };
  },
};

const ListQuerySchema: Schema<EndpointQuery> = {
  parse(input) {
    const obj = asRecord(input);
    const endpoint = obj?.["endpoint"];
    if (typeof endpoint !== "string" || endpoint.length === 0) {
      return { ok: false, issues: ["endpoint query parameter is required"] };
    }
    const checked = validatePushEndpoint(endpoint);
    if (!checked.ok) {
      return { ok: false, issues: [`invalid endpoint: ${checked.reason}`] };
    }
    return { ok: true, value: { endpoint } };
  },
};

const DeleteQuerySchema: Schema<{ endpoint?: string }> = {
  parse(input) {
    const obj = asRecord(input);
    const endpoint = obj?.["endpoint"];
    if (endpoint === undefined) return { ok: true, value: {} };
    if (typeof endpoint !== "string" || endpoint.length === 0) {
      return { ok: false, issues: ["endpoint must be a non-empty string"] };
    }
    return { ok: true, value: { endpoint } };
  },
};

export function createAlertRoutes(deps: AlertRouteDeps): AnyRoute[] {
  const vapidRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: VAPID_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 1_000,
    async handler() {
      if (deps.vapid === null) return json({ enabled: false }, 200, "no-store");
      return json({ enabled: true, publicKey: deps.vapid.publicKey }, 200, "no-store");
    },
  };

  const createRoute: Route<unknown, CreateAlertBody, Response> = {
    method: "POST",
    path: ALERTS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 10 } },
    body: { schema: CreateAlertSchema, maxBytes: MAX_BODY_BYTES },
    cache: "no-store",
    deadlineMs: 2_000,
    async handler(ctx) {
      if (deps.vapid === null) {
        return errorOf("unavailable", { reason: "alerts_disabled" });
      }
      const created = deps.store.create(ctx.body, ctx.now);
      if (!created.ok) {
        if (created.reason === "cooldown" || created.reason === "endpoint_cap") {
          return errorOf("rate_limited", { scope: created.reason });
        }
        return errorOf("unavailable", { reason: created.reason });
      }
      return json({ alert: toAlertView(created.alert) }, 201, "no-store");
    },
  };

  const listRoute: Route<EndpointQuery, unknown, Response> = {
    method: "GET",
    path: ALERTS_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: ListQuerySchema,
    cache: "no-store",
    deadlineMs: 1_000,
    async handler(ctx) {
      const active = deps.store.listByEndpoint(ctx.query.endpoint, { activeOnly: true });
      return json({ alerts: active.map(toAlertView) }, 200, "no-store");
    },
  };

  const deleteRoute: Route<{ endpoint?: string }, unknown, Response> = {
    method: "DELETE",
    path: ALERT_ITEM_PATH,
    access: "public",
    limit: { perClient: { perMinute: 30, burst: 15 } },
    query: DeleteQuerySchema,
    cache: "no-store",
    deadlineMs: 1_000,
    async handler(ctx) {
      if (ctx.req.headers.get("sec-fetch-site") === "cross-site") {
        return errorOf("cross_site");
      }
      const id = ctx.params["id"] ?? "";
      if (!ALERT_ID_RE.test(id)) return errorOf("not_found");
      const endpoint = ctx.query.endpoint ?? ctx.req.headers.get("x-push-endpoint") ?? "";
      const checked = validatePushEndpoint(endpoint);
      if (!checked.ok) {
        return errorOf("bad_request", { reason: checked.reason });
      }
      const removed = deps.store.deleteById(id, endpoint);
      if (!removed) return errorOf("not_found");
      return json({ deleted: true, id }, 200, "no-store");
    },
  };

  return [vapidRoute, createRoute, listRoute, deleteRoute];
}
