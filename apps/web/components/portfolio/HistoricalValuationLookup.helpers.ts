/**
 * Pure date conversion, memory-only fetcher, and bigint-safe display-edge position
 * valuation helpers for `<HistoricalValuationLookup />` (Rules 3, 7, 12, 13).
 */
import { rawToUsd } from "@upb/core/format";
import type { PortfolioHolding } from "../pages/portfolio-math";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_YEAR = 2009;
const MAX_YEAR = 2100;
const MS_PER_DAY = 24 * 60 * 60_000;

export interface HistoricalSnapshotWire {
  readonly coinId: string | null;
  readonly symbol: string | null;
  readonly date: string;
  readonly priceUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly source: "coingecko";
  readonly observedAt: number | null;
  readonly reason: string | null;
}

export type HistoricalLookupFetchResult =
  | { readonly ok: true; readonly data: HistoricalSnapshotWire }
  | { readonly ok: false; readonly message: string };

export interface HistoricalPositionValuation {
  readonly historicalValueUsd: number | null;
  readonly currentValueUsd: number | null;
  readonly deltaUsd: number | null;
  readonly deltaPct: number | null;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Formats a UTC timestamp shifted back by `days` as `YYYY-MM-DD`. */
export function isoDateDaysAgo(nowMs: number, days: number): string {
  const dt = new Date(nowMs - Math.max(0, Math.floor(days)) * MS_PER_DAY);
  const yyyy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Parses validated ASCII digits (`0-9`) into a small integer (calendar year/month/day). */
function asciiDigits(digits: string): number {
  let out = 0;
  for (let i = 0; i < digits.length; i++) {
    out = out * 10 + (digits.charCodeAt(i) - 48);
  }
  return out;
}

/** Validates a strict `YYYY-MM-DD` real calendar date (2009-2100) and converts to `dd-mm-yyyy`. */
export function isoToDdMmYyyy(isoDate: string): string | null {
  const m = ISO_DATE_RE.exec(isoDate.trim());
  if (m === null) return null;
  const yyyy = asciiDigits(m[1] ?? "");
  const mm = asciiDigits(m[2] ?? "");
  const dd = asciiDigits(m[3] ?? "");
  if (yyyy < MIN_YEAR || yyyy > MAX_YEAR || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return null;
  }
  const check = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (
    check.getUTCFullYear() !== yyyy ||
    check.getUTCMonth() !== mm - 1 ||
    check.getUTCDate() !== dd
  ) {
    return null;
  }
  return `${String(dd).padStart(2, "0")}-${String(mm).padStart(2, "0")}-${String(yyyy).padStart(4, "0")}`;
}

/** True when a valid `YYYY-MM-DD` date is strictly after the UTC calendar day of `nowMs`. */
export function isFutureIsoDate(isoDate: string, nowMs: number): boolean {
  const m = ISO_DATE_RE.exec(isoDate.trim());
  if (m === null) return false;
  const targetDayMs = Date.UTC(
    asciiDigits(m[1] ?? ""),
    asciiDigits(m[2] ?? "") - 1,
    asciiDigits(m[3] ?? ""),
  );
  const current = new Date(nowMs);
  const todayUtcMs = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate(),
  );
  return targetDayMs > todayUtcMs;
}

/**
 * Computes implied historical USD value and change vs current value from a `bigint` holding.
 * Fails closed to `null` whenever historical price or live holding value is unavailable.
 */
export function computeHistoricalPosition(
  holding: PortfolioHolding | null,
  historicalPriceUsd: number | null,
): HistoricalPositionValuation {
  if (holding === null) {
    return { historicalValueUsd: null, currentValueUsd: null, deltaUsd: null, deltaPct: null };
  }
  const historicalValueUsd = rawToUsd(holding.raw, holding.token.decimals, historicalPriceUsd);
  const currentValueUsd = holding.valueUsd;
  if (historicalValueUsd === null || currentValueUsd === null) {
    return { historicalValueUsd, currentValueUsd, deltaUsd: null, deltaPct: null };
  }
  const deltaUsd = currentValueUsd - historicalValueUsd;
  const deltaPct = historicalValueUsd > 0 ? (deltaUsd / historicalValueUsd) * 100 : null;
  return { historicalValueUsd, currentValueUsd, deltaUsd, deltaPct };
}

/** Formats signed USD + percentage delta (or `"—"` when missing). */
export function formatSignedDelta(deltaUsd: number | null, deltaPct: number | null): string {
  if (deltaUsd === null || !Number.isFinite(deltaUsd)) return "—";
  const sign = deltaUsd >= 0 ? "+" : "-";
  const abs = Math.abs(deltaUsd);
  const usdText = abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (deltaPct === null || !Number.isFinite(deltaPct)) {
    return `${sign}$${usdText}`;
  }
  const pctSign = deltaPct >= 0 ? "+" : "-";
  return `${sign}$${usdText} (${pctSign}${Math.abs(deltaPct).toFixed(1)}%)`;
}

export function describeHistoryReason(reason: string | null): string {
  if (reason === "no_snapshot_data" || reason === "not_found") {
    return "No historical price snapshot available for this token on that date.";
  }
  if (reason === "rate_limited") {
    return "Historical snapshot API is temporarily rate-limited. Try again shortly.";
  }
  if (reason === "unavailable" || reason === "unreachable") {
    return "Historical snapshot data is unavailable right now.";
  }
  return "Historical price unavailable for the selected date.";
}

/** Fetches `GET /api/v1/tokens/:key/history?date=dd-mm-yyyy` strictly in memory. */
export async function fetchHistoricalSnapshot(
  tokenKey: string,
  dateDdMmYyyy: string,
  fetchFn: typeof fetch = defaultFetch,
  signal?: AbortSignal,
): Promise<HistoricalLookupFetchResult> {
  const cleanKey = tokenKey.trim();
  if (cleanKey.length === 0) return { ok: false, message: "Select a token first." };
  try {
    const url = `/api/v1/tokens/${encodeURIComponent(cleanKey)}/history?date=${encodeURIComponent(dateDdMmYyyy)}`;
    const res = await fetchFn(url, {
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) {
      if (res.status === 400) {
        return { ok: false, message: "Enter a valid past calendar date." };
      }
      return { ok: false, message: `Snapshot lookup failed (HTTP ${res.status}).` };
    }
    const body = (await res.json()) as HistoricalSnapshotWire;
    if (typeof body !== "object" || body === null || typeof body.date !== "string") {
      return { ok: false, message: "Unexpected response from historical snapshot API." };
    }
    return { ok: true, data: body };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, message: "aborted" };
    }
    return { ok: false, message: "Could not reach historical snapshot service." };
  }
}
