/**
 * CoinGecko Webhooks Beta → VAPID Web Push bridge (`POST /api/v1/webhooks/coingecko`):
 * - Declares `access: "public"` (called externally by CoinGecko, not internal bearer token).
 * - Fails closed with HTTP 503 when `COINGECKO_WEBHOOK_SECRET` is unset.
 * - Verifies `x-cg-signature` via HMAC-SHA256 + `timingSafeEqual` over raw request bytes.
 * - Deduplicates delivery IDs in a bounded in-memory set and dispatches transient pushes only
 *   (never writes payloads to disk; Rule 1, Rule 2, Rule 13).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { TokenInfo } from "@upb/core/model/amount";
import type { FetchFn, Secret } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import {
  buildTokenLookup,
  formatWebhookPush,
  isSupportedWebhookEvent,
  matchWebhookTargets,
  parseWebhookEnvelope,
} from "./coingecko-webhook-format";
import { sendWebPush } from "./push";
import type { AlertStore } from "./store";
import type { VapidConfig } from "./vapid";

export const COINGECKO_WEBHOOK_PATH = "/api/v1/webhooks/coingecko";

const MAX_WEBHOOK_BODY_BYTES = 65_536;
const DEFAULT_MAX_DEDUPE_IDS = 2_048;
const MAX_PUSH_FANOUT = 50;
const HEX_SHA256_RE = /^[0-9a-f]{64}$/i;

export interface CoinGeckoWebhookDeps {
  readonly store: AlertStore;
  /** null gracefully no-ops push delivery while still enforcing HMAC and dedupe. */
  readonly vapid: VapidConfig | null;
  /** null/undefined fails closed with HTTP 503. */
  readonly webhookSecret: Secret | null | undefined;
  readonly fetch?: FetchFn;
  readonly tokens?: readonly TokenInfo[];
  readonly maxDedupeIds?: number;
}

export interface CoinGeckoWebhookResponse {
  readonly accepted: boolean;
  readonly duplicate: boolean;
  readonly ignored?: boolean;
  readonly event: string;
  readonly deliveryId: string | null;
  readonly matched: number;
  readonly sent: number;
  readonly failed: number;
  readonly vapidConfigured: boolean;
}

/** Verifies `x-cg-signature` (raw hex or `sha256=<hex>`) via HMAC-SHA256 + timingSafeEqual. */
export function verifyCoinGeckoSignature(
  rawBody: Uint8Array,
  signatureHeader: string | null,
  webhookSecret: string,
): boolean {
  if (signatureHeader === null || webhookSecret.length === 0) return false;
  const trimmed = signatureHeader.trim();
  const hexPart = trimmed.toLowerCase().startsWith("sha256=") ? trimmed.slice(7).trim() : trimmed;
  if (!HEX_SHA256_RE.test(hexPart)) return false;

  const received = Buffer.from(hexPart, "hex");
  const expected = createHmac("sha256", webhookSecret).update(rawBody).digest();
  return received.length === expected.length && timingSafeEqual(expected, received);
}

/** Bounded FIFO in-memory set for webhook delivery ID deduplication (never touches disk). */
export function createBoundedDedupeSet(maxSize: number): {
  has(id: string): boolean;
  add(id: string): void;
  readonly size: number;
} {
  const cap = Math.max(1, Math.floor(maxSize));
  const ids = new Set<string>();
  return {
    has: (id) => ids.has(id),
    add(id) {
      if (ids.has(id)) return;
      if (ids.size >= cap) {
        const oldest = ids.values().next().value;
        if (oldest !== undefined) ids.delete(oldest);
      }
      ids.add(id);
    },
    get size() {
      return ids.size;
    },
  };
}

type RawReadResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false;
      readonly reason: "content_length" | "too_large" | "empty" | "unreadable";
    };

async function readRawBody(request: Request, maxBytes: number): Promise<RawReadResult> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d{1,15}$/.test(declared)) return { ok: false, reason: "content_length" };
    if (Number.parseInt(declared, 10) > maxBytes) return { ok: false, reason: "too_large" };
  }
  if (request.body === null) return { ok: false, reason: "empty" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return { ok: false, reason: "empty" };
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

export function createCoinGeckoWebhookRoutes(deps: CoinGeckoWebhookDeps): readonly AnyRoute[] {
  const lookup = buildTokenLookup(deps.tokens ?? REVIEWED_TOKENS);
  const seenDeliveries = createBoundedDedupeSet(deps.maxDedupeIds ?? DEFAULT_MAX_DEDUPE_IDS);

  const webhookRoute: Route<unknown, unknown, Response> = {
    method: "POST",
    path: COINGECKO_WEBHOOK_PATH,
    access: "public",
    limit: {
      perClient: { perMinute: 120, burst: 40 },
      global: { perMinute: 600, concurrency: 20 },
    },
    cache: "no-store",
    deadlineMs: 5_000,
    async handler(ctx) {
      const secretText = deps.webhookSecret?.reveal() ?? "";
      if (secretText.length === 0) {
        return errorOf("unavailable", { reason: "webhook_unconfigured" });
      }

      const sigHeader = ctx.req.headers.get("x-cg-signature");
      if (sigHeader === null || sigHeader.trim().length === 0) {
        return errorOf("unauthorized", { reason: "missing_signature" });
      }

      const raw = await readRawBody(ctx.req, MAX_WEBHOOK_BODY_BYTES);
      if (!raw.ok) return errorOf("bad_request", { reason: raw.reason });

      if (!verifyCoinGeckoSignature(raw.bytes, sigHeader, secretText)) {
        return errorOf("unauthorized", { reason: "invalid_signature" });
      }

      let decodedText: string;
      try {
        decodedText = new TextDecoder("utf-8", { fatal: true }).decode(raw.bytes);
      } catch {
        return errorOf("bad_request", { reason: "encoding" });
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(decodedText) as unknown;
      } catch {
        return errorOf("bad_request", { reason: "json" });
      }

      const headerDeliveryId =
        ctx.req.headers.get("x-cg-delivery-id") ?? ctx.req.headers.get("x-webhook-id");
      const envelope = parseWebhookEnvelope(parsedJson, headerDeliveryId);
      if (envelope === null) {
        return errorOf("bad_request", { reason: "invalid_payload" });
      }

      const vapidConfigured = deps.vapid !== null;
      if (!isSupportedWebhookEvent(envelope.event)) {
        const body: CoinGeckoWebhookResponse = {
          accepted: true,
          duplicate: false,
          ignored: true,
          event: envelope.event,
          deliveryId: envelope.deliveryId,
          matched: 0,
          sent: 0,
          failed: 0,
          vapidConfigured,
        };
        return json(body, 200, "no-store");
      }

      if (envelope.deliveryId !== null) {
        if (seenDeliveries.has(envelope.deliveryId)) {
          const body: CoinGeckoWebhookResponse = {
            accepted: true,
            duplicate: true,
            event: envelope.event,
            deliveryId: envelope.deliveryId,
            matched: 0,
            sent: 0,
            failed: 0,
            vapidConfigured,
          };
          return json(body, 200, "no-store");
        }
        seenDeliveries.add(envelope.deliveryId);
      }

      const { targets, primarySymbol } = matchWebhookTargets(
        envelope.event,
        envelope.data,
        deps.store.listActive(),
        lookup,
      );
      const boundedTargets = targets.slice(0, MAX_PUSH_FANOUT);

      let sent = 0;
      let failed = 0;
      if (deps.vapid !== null && boundedTargets.length > 0) {
        const payload = formatWebhookPush(
          envelope.event,
          envelope.data,
          primarySymbol,
          envelope.deliveryId,
          ctx.now,
        );
        const vapid = deps.vapid;
        const results = await Promise.all(
          boundedTargets.map((target) =>
            sendWebPush(target, payload, {
              vapid,
              now: ctx.now,
              ...(deps.fetch !== undefined ? { fetchFn: deps.fetch } : {}),
              signal: ctx.signal,
            }),
          ),
        );
        for (const r of results) {
          if (r.ok) sent++;
          else failed++;
        }
      }

      const body: CoinGeckoWebhookResponse = {
        accepted: true,
        duplicate: false,
        event: envelope.event,
        deliveryId: envelope.deliveryId,
        matched: boundedTargets.length,
        sent,
        failed,
        vapidConfigured,
      };
      return json(body, 200, "no-store");
    },
  };

  return [webhookRoute];
}
