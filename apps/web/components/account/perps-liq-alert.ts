/**
 * Pure liquidation-buffer math (exact BigInt E18) and 1-click Web Push registration helper
 * for perpetual positions on `/portfolio` (`POST /api/v1/alerts`).
 * Fails closed whenever `liquidationPriceUsd <= 0`, symbol has no canonical mint, or VAPID/Push is off.
 */
import { toDecimalString } from "@upb/core/decimal";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import {
  formatUsdDecimal,
  type PerpsAccountPositionWire,
  parseSignedUsdE18,
  perpSymbolToTokenSymbol,
} from "./perps-account-api";

export type AlertDirection = "above" | "below";

export interface PerpLiqAlertPlan {
  readonly mint: string;
  readonly symbol: string;
  readonly direction: AlertDirection;
  readonly targetPriceUsd: string;
  readonly formattedTargetUsd: string;
}

export interface PushSubscriptionWire {
  readonly endpoint: string;
  readonly keys?: { readonly p256dh?: string; readonly auth?: string };
}

export type CreatePerpLiqAlertResult =
  | { readonly ok: true; readonly plan: PerpLiqAlertPlan; readonly alertId: string }
  | { readonly ok: false; readonly message: string };

const REVIEWED_BY_SYMBOL = new Map(REVIEWED_TOKENS.map((t) => [t.symbol, t]));

/**
 * Computes a 10% pre-liquidation alert plan in exact E18 bigint:
 * - long:  `liqPrice * 1.10`, direction `"below"`
 * - short: `liqPrice * 0.90`, direction `"above"`
 * Returns `null` when liquidation price is missing/non-positive or no canonical mint matches.
 */
export function computeLiqAlertPlan(position: PerpsAccountPositionWire): PerpLiqAlertPlan | null {
  const liqE18 = parseSignedUsdE18(position.liquidationPriceUsd);
  if (liqE18 === null || liqE18 <= 0n) return null;

  const tokenSym = perpSymbolToTokenSymbol(position.symbol);
  if (tokenSym === null) return null;
  const token = REVIEWED_BY_SYMBOL.get(tokenSym);
  if (token === undefined) return null;

  const isLong = position.side === "long";
  const targetE18 = isLong ? (liqE18 * 110n) / 100n : (liqE18 * 90n) / 100n;
  if (targetE18 <= 0n) return null;

  const targetPriceUsd = toDecimalString(targetE18, 18);
  return {
    mint: token.mint,
    symbol: token.symbol,
    direction: isLong ? "below" : "above",
    targetPriceUsd,
    formattedTargetUsd: formatUsdDecimal(targetPriceUsd),
  };
}

function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const standard = `${base64Url}${padding}`.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(standard);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function defaultSubscribePush(publicKey: string): Promise<PushSubscriptionWire> {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    throw new Error("This browser does not support Web Push notifications.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted.");
  }
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub =
    existing ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToUint8Array(publicKey),
    }));
  const json = sub.toJSON();
  if (typeof json.endpoint !== "string") {
    throw new Error("Browser returned an invalid push subscription.");
  }
  return { endpoint: json.endpoint, ...(json.keys !== undefined ? { keys: json.keys } : {}) };
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Registers a 10% pre-liquidation Web Push alert via `GET /api/v1/alerts/vapid` + `POST /api/v1/alerts`. */
export async function createPerpLiqAlert(params: {
  readonly position: PerpsAccountPositionWire;
  readonly fetchFn?: typeof fetch;
  readonly subscribePush?: (publicKey: string) => Promise<PushSubscriptionWire>;
}): Promise<CreatePerpLiqAlertResult> {
  const plan = computeLiqAlertPlan(params.position);
  if (plan === null) {
    return { ok: false, message: "No valid liquidation price available for this position." };
  }
  const fetchFn = params.fetchFn ?? defaultFetch;
  const subscribePush = params.subscribePush ?? defaultSubscribePush;

  try {
    const vapidRes = await fetchFn("/api/v1/alerts/vapid", {
      headers: { accept: "application/json" },
    });
    if (!vapidRes.ok) {
      return { ok: false, message: `Alerts unavailable (HTTP ${vapidRes.status}).` };
    }
    const vapid = (await vapidRes.json()) as
      | { readonly enabled: false }
      | { readonly enabled: true; readonly publicKey: string };
    if (!vapid.enabled || typeof vapid.publicKey !== "string" || vapid.publicKey.length === 0) {
      return { ok: false, message: "Price alerts are currently disabled on this server." };
    }

    const subscription = await subscribePush(vapid.publicKey);
    const res = await fetchFn("/api/v1/alerts", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        mint: plan.mint,
        symbol: plan.symbol,
        direction: plan.direction,
        targetPriceUsd: plan.targetPriceUsd,
        subscription,
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      readonly alert?: { readonly id?: string };
      readonly error?: { readonly message?: string };
      readonly message?: string;
    } | null;
    if (!res.ok || typeof body?.alert?.id !== "string") {
      const msg =
        body?.error?.message ?? body?.message ?? `Could not create alert (HTTP ${res.status}).`;
      return { ok: false, message: msg };
    }
    return { ok: true, plan, alertId: body.alert.id };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Could not create liquidation alert.",
    };
  }
}
