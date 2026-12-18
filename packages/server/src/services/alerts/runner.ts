/**
 * Periodic Web Push alert evaluator (fail closed, zero I/O when no active alerts exist):
 * fetches fresh observed prices for active alert mints, evaluates exact E18 bigint thresholds,
 * sends RFC 8291 encrypted push notifications, marks triggered alerts, and prunes 404/410 endpoints.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import type { Mint, PriceE18, TokenInfo } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { Clock, FetchFn, Logger, Secret, Timers } from "@upb/core/model/runtime";
import type { AnyRoute } from "../../http/types";
import { createCoinGeckoWebhookRoutes } from "./coingecko-webhook";
import { evaluateAlerts } from "./evaluate";
import { sendWebPush } from "./push";
import { createAlertRoutes } from "./routes";
import { AlertStore } from "./store";
import { loadVapidConfig, type VapidConfig } from "./vapid";

export const DEFAULT_ALERT_POLL_MS = 30_000;
const PUSH_TIMEOUT_MS = 8_000;
const PUSH_CONCURRENCY = 4;
const MAX_CONSECUTIVE_PUSH_FAILURES = 5;

export interface AlertRunnerDeps {
  readonly store: AlertStore;
  readonly vapid: VapidConfig | null;
  readonly coingecko: Pick<CoinGecko, "shopPrices">;
  readonly clock: Clock;
  readonly timers: Timers;
  readonly fetchFn: FetchFn;
  readonly log: Logger;
  readonly intervalMs?: number;
}

export interface AlertRunner {
  /** Runs one evaluation cycle immediately (useful in tests & manual ticks). */
  tick(): Promise<{ readonly checked: number; readonly triggered: number; readonly sent: number }>;
  start(): void;
  stop(): void;
}

export function createAlertRunner(deps: AlertRunnerDeps): AlertRunner {
  const intervalMs = Math.max(5_000, deps.intervalMs ?? DEFAULT_ALERT_POLL_MS);
  let timer: ReturnType<Timers["setTimeout"]> | null = null;
  let running = false;
  let inFlight = false;
  const consecutiveFailures = new Map<string, number>();

  const tick = async () => {
    const vapid = deps.vapid;
    if (vapid === null || inFlight) return { checked: 0, triggered: 0, sent: 0 };
    const active = deps.store.listActive();
    if (active.length === 0) return { checked: 0, triggered: 0, sent: 0 };

    inFlight = true;
    try {
      const mints = [...new Set(active.map((a) => a.mint))];
      const rawPrices = await deps.coingecko.shopPrices(mints).catch(() => null);
      if (rawPrices === null || rawPrices.size === 0) {
        return { checked: active.length, triggered: 0, sent: 0 };
      }
      const priceMap = new Map<string, Observed<PriceE18>>();
      for (const [m, obs] of rawPrices) {
        if (obs !== null) {
          priceMap.set(m as Mint, {
            value: obs.value.value,
            observedAt: obs.observedAt,
            fetchedAt: obs.fetchedAt,
            source: obs.source,
          });
        }
      }

      const now = deps.clock.now();
      const hits = evaluateAlerts(active, priceMap, now);
      let sent = 0;

      const deliverOne = async (hit: (typeof hits)[number]) => {
        const { alert } = hit;
        const dirWord = alert.direction === "above" ? "rose above" : "dropped below";
        const res = await sendWebPush(
          { endpoint: alert.endpoint, p256dh: alert.p256dh, auth: alert.auth },
          {
            title: `${alert.symbol} Price Alert`,
            body: `${alert.symbol} ${dirWord} $${alert.targetPriceUsd} (now $${hit.observedPriceUsd})`,
            symbol: alert.symbol,
            url: `/t/${encodeURIComponent(alert.symbol)}`,
            tag: `alert-${alert.id}`,
          },
          {
            vapid,
            now,
            urgency: "high",
            fetchFn: deps.fetchFn,
            signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
          },
        );
        if (res.ok) {
          sent += 1;
          consecutiveFailures.delete(alert.id);
          deps.store.markTriggered(alert.id, now, hit.observedPriceUsd);
        } else if (res.gone) {
          consecutiveFailures.delete(alert.id);
          deps.store.deleteById(alert.id, alert.endpoint);
        } else {
          const fails = (consecutiveFailures.get(alert.id) ?? 0) + 1;
          if (!res.retry || fails >= MAX_CONSECUTIVE_PUSH_FAILURES) {
            consecutiveFailures.delete(alert.id);
            deps.store.deleteById(alert.id, alert.endpoint);
          } else {
            consecutiveFailures.set(alert.id, fails);
          }
        }
      };

      for (let i = 0; i < hits.length; i += PUSH_CONCURRENCY) {
        await Promise.all(hits.slice(i, i + PUSH_CONCURRENCY).map((hit) => deliverOne(hit)));
      }

      if (hits.length > 0) {
        deps.log.info("order.alerts_evaluated", {
          checked: active.length,
          triggered: hits.length,
          sent,
        });
      }
      return { checked: active.length, triggered: hits.length, sent };
    } finally {
      inFlight = false;
    }
  };

  const scheduleNext = () => {
    if (!running || deps.vapid === null) return;
    timer = deps.timers.setTimeout(() => {
      timer = null;
      void tick().finally(scheduleNext);
    }, intervalMs);
  };

  return {
    tick,
    start() {
      if (running || deps.vapid === null) return;
      running = true;
      scheduleNext();
    },
    stop() {
      running = false;
      if (timer !== null) {
        deps.timers.clearTimeout(timer);
        timer = null;
      }
    },
  };
}

/** Wires AlertStore, VAPID config, alert HTTP routes, CoinGecko webhook, and periodic evaluator. */
export function mountAlertsExtension(params: {
  readonly vapidPublicKey: string | null;
  readonly vapidPrivateKey: Secret | null;
  readonly vapidSubject: string | null;
  readonly webhookSecret: Secret | null;
  readonly coingecko: Pick<CoinGecko, "shopPrices">;
  readonly clock: Clock;
  readonly timers: Timers;
  readonly fetchFn: FetchFn;
  readonly log: Logger;
  readonly tokens: readonly TokenInfo[];
  readonly persistPath?: string | null;
}): { readonly routes: readonly AnyRoute[]; readonly stop: () => void } {
  const { vapidPublicKey, vapidPrivateKey, vapidSubject } = params;
  const vapid =
    vapidPublicKey && vapidPrivateKey && vapidSubject
      ? loadVapidConfig({
          publicKey: vapidPublicKey,
          privateKey: vapidPrivateKey.reveal(),
          subject: vapidSubject,
        })
      : null;
  const store = new AlertStore(
    params.persistPath !== undefined ? { persistPath: params.persistPath } : {},
  );
  const runner = createAlertRunner({
    store,
    vapid,
    coingecko: params.coingecko,
    clock: params.clock,
    timers: params.timers,
    fetchFn: params.fetchFn,
    log: params.log,
  });
  runner.start();
  return {
    routes: [
      ...createAlertRoutes({ store, vapid }),
      ...createCoinGeckoWebhookRoutes({
        store,
        vapid,
        webhookSecret: params.webhookSecret,
        fetch: params.fetchFn,
        tokens: params.tokens,
      }),
    ],
    stop: () => runner.stop(),
  };
}
