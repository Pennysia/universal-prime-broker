/**
 * Limits shared by every client of one route: requests per minute, per hour, and how many may
 * run at once. They protect the upstream budgets (CoinGecko, RPC, providers) whatever the
 * client identity is. A request is admitted only if every limit has room, and only then are
 * tokens taken; a concurrency slot is held until the work settles, whether it returns, throws
 * or is aborted.
 */
import type { Clock } from "@upb/core/model/runtime";

export interface GlobalLimit {
  perMinute?: number;
  perHour?: number;
  concurrency?: number;
}

export type Admission =
  | { ok: true; release(): void }
  | { ok: false; reason: "concurrency" | "minute" | "hour"; retryAfterS: number };

export interface GlobalLimiter {
  admit(routeKey: string, limit: GlobalLimit): Admission;
  /** Slots in use for a route (for tests and /internal/status). */
  inUse(routeKey: string): number;
}

interface Window {
  /** Requests left, fixed point: one request = periodMs units; refills 1 unit per ms per rate. */
  units: number;
  at: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

function positive(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
    throw new RangeError(`global limit: ${name} must be an integer ≥ 1`);
  }
}

/** Units in a window of `rate` requests per `periodMs`, refilled to now (not stored). */
function level(window: Window | undefined, rate: number, periodMs: number, now: number): number {
  const capacity = rate * periodMs;
  if (window === undefined) return capacity;
  return Math.min(capacity, window.units + Math.max(0, now - window.at) * rate);
}

export function createGlobalLimiter(options: { clock: Clock }): GlobalLimiter {
  const { clock } = options;
  const windows = new Map<string, Window>();
  const slots = new Map<string, number>();

  return {
    inUse: (routeKey) => slots.get(routeKey) ?? 0,
    admit(routeKey, limit) {
      positive("perMinute", limit.perMinute);
      positive("perHour", limit.perHour);
      positive("concurrency", limit.concurrency);
      const now = clock.now();
      const running = slots.get(routeKey) ?? 0;
      if (limit.concurrency !== undefined && running >= limit.concurrency) {
        return { ok: false, reason: "concurrency", retryAfterS: 1 };
      }
      const periods = [
        { name: "minute" as const, rate: limit.perMinute, periodMs: MINUTE_MS },
        { name: "hour" as const, rate: limit.perHour, periodMs: HOUR_MS },
      ];
      const next: [string, Window][] = [];
      for (const { name, rate, periodMs } of periods) {
        if (rate === undefined) continue;
        const key = `${routeKey}\n${name}`;
        const units = level(windows.get(key), rate, periodMs, now);
        if (units < periodMs) {
          const retryAfterS = Math.max(1, Math.ceil((periodMs - units) / rate / 1000));
          return { ok: false, reason: name, retryAfterS };
        }
        next.push([key, { units: units - periodMs, at: now }]);
      }
      for (const [key, window] of next) windows.set(key, window);
      slots.set(routeKey, running + 1);
      let released = false;
      return {
        ok: true,
        release() {
          if (released) return;
          released = true;
          const left = (slots.get(routeKey) ?? 1) - 1;
          if (left <= 0) slots.delete(routeKey);
          else slots.set(routeKey, left);
        },
      };
    },
  };
}

/** Runs `work` holding the admission's slot, and releases it however `work` ends. */
export async function withAdmission<T>(
  admission: { release(): void },
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } finally {
    admission.release();
  }
}
