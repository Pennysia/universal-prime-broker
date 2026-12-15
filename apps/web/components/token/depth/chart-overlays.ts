/**
 * Multi-series chart overlay definitions, storage defaults, alignment, domain lifting,
 * directional volume bar helpers, and compact value formatting.
 */
import type { ChartOverlays, ChartRange, SeriesPoint } from "./types";

export type OverlayId = "marketCap" | "holders" | "supply" | "volume" | "liquidity" | "traders";
export type ToggleId = OverlayId | "price" | "smartMoney";

export interface OverlayDef {
  readonly id: OverlayId;
  readonly label: string;
  readonly about: string;
  readonly color: string;
  readonly mark: "line" | "bars";
}

/** Fixed display order and semantic CSS-token colors for all 6 overlays. */
export const OVERLAYS: readonly OverlayDef[] = [
  {
    id: "marketCap",
    label: "Market cap",
    about: "Market cap (price × circulating supply) from CoinGecko on its own vertical scale.",
    color: "var(--chart-s5)",
    mark: "line",
  },
  {
    id: "holders",
    label: "Holders",
    about: "Wallets holding the token over time on an independent scale.",
    color: "var(--chart-s1)",
    mark: "line",
  },
  {
    id: "supply",
    label: "Circulation",
    about: "Circulating supply derived from CoinGecko market cap ÷ price (stepped line).",
    color: "var(--chart-s2)",
    mark: "line",
  },
  {
    id: "volume",
    label: "Volume",
    about: "USD traded per period along the bottom band: green when price rose, red when it fell.",
    color: "var(--chart-volume)",
    mark: "bars",
  },
  {
    id: "liquidity",
    label: "Liquidity",
    about: "Pooled USD liquidity depth over time on an independent scale.",
    color: "var(--chart-s3)",
    mark: "line",
  },
  {
    id: "traders",
    label: "Traders",
    about: "Active unique trading wallets over time on an independent scale.",
    color: "var(--chart-s4)",
    mark: "line",
  },
];

export const VOLUME_HEIGHT = 0.22;
export const VOLUME_GAP = 0.08;
export const VOLUME_LIFT = VOLUME_HEIGHT + VOLUME_GAP;
export const MIN_RELATIVE_SPAN = 0.0002;
export const MIN_COVERAGE = 0.1;

export const PRICE_STORAGE_KEY = "pennysia.chart.price";
export const OVERLAY_STORAGE_KEY = "pennysia.chart.overlays";
export const DEFAULT_OVERLAYS: readonly OverlayId[] = ["volume"];

export const SERIES_SLACK_MS: Readonly<Record<ChartRange, number>> = {
  "1H": 10 * 60_000,
  "1D": 90 * 60_000,
  "1W": 6 * 3_600_000,
  "1M": 12 * 3_600_000,
  "1Y": 3 * 86_400_000,
  ALL: 7 * 86_400_000,
};

export function parseStoredPrice(raw: string | null): boolean {
  return raw !== "0";
}

/**
 * Restores stored overlay selections; defaults to `["volume"]` when nothing was stored yet.
 * An explicit empty string `""` means the user unticked every overlay.
 */
export function parseStoredOverlays(raw: string | null): OverlayId[] {
  if (raw === null) return [...DEFAULT_OVERLAYS];
  if (raw.trim() === "") return [];
  const want = new Set(raw.split(",").map((s) => s.trim()));
  return OVERLAYS.filter((o) => want.has(o.id)).map((o) => o.id);
}

/** Extracts a sanitized ascending SeriesPoint array for an overlay from the chart payload. */
export function overlayPointsOf(
  overlays: ChartOverlays | undefined,
  id: OverlayId,
  fallbackMarketCap?: readonly SeriesPoint[],
): readonly SeriesPoint[] {
  const raw = id === "marketCap" ? (overlays?.marketCap ?? fallbackMarketCap) : overlays?.[id];
  if (!raw || raw.length === 0) return [];
  const out: SeriesPoint[] = [];
  for (const pt of raw) {
    if (!Number.isFinite(pt.t) || !Number.isFinite(pt.v) || pt.v < 0) continue;
    const prev = out[out.length - 1];
    if (prev !== undefined && pt.t <= prev.t) continue;
    out.push(pt);
  }
  return out;
}

/** Aligns an overlay series onto ascending `times` via linear interpolation or step-hold. */
export function alignSeries(
  times: readonly number[],
  points: readonly SeriesPoint[],
  slackMs = 0,
  opts: { readonly step?: boolean } = {},
): (number | null)[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return times.map(() => null);
  let i = 0;
  return times.map((t) => {
    if (t < first.t) return null;
    if (t >= last.t) return t - last.t <= slackMs ? last.v : null;
    while (i + 1 < points.length && (points[i + 1]?.t ?? Number.POSITIVE_INFINITY) <= t) {
      i += 1;
    }
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) return null;
    if (opts.step) return a.v;
    const span = b.t - a.t;
    return span <= 0 ? a.v : a.v + ((b.v - a.v) * (t - a.t)) / span;
  });
}

/** True when aligned values have >= 2 non-null readings covering >= 10% of the chart span. */
export function enoughToDraw(
  times: readonly number[],
  values: readonly (number | null)[],
): boolean {
  const start = times[0];
  const end = times[times.length - 1];
  if (start === undefined || end === undefined || end <= start) return false;
  let first: number | null = null;
  let last: number | null = null;
  let count = 0;
  for (let idx = 0; idx < values.length; idx += 1) {
    const v = values[idx];
    const t = times[idx];
    if (v === null || v === undefined || t === undefined) continue;
    first ??= t;
    last = t;
    count += 1;
  }
  if (count < 2 || first === null || last === null) return false;
  return (last - first) / (end - start) >= MIN_COVERAGE;
}

/** Independent Y domain for a line overlay with minimum relative span and vertical padding. */
export function overlayDomain(values: readonly (number | null)[]): [number, number] | null {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v === null || !Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const mid = (lo + hi) / 2;
  const span = Math.max(hi - lo, Math.abs(mid) * MIN_RELATIVE_SPAN, 1e-9);
  const half = (span * 1.24) / 2;
  return [mid - half, mid + half];
}

/** Stretches the bottom of `[lo, hi]` so the lowest point sits `lift` above the plot floor. */
export function liftDomain([lo, hi]: readonly [number, number], lift: number): [number, number] {
  if (!(lift > 0 && lift < 1) || !(hi > lo)) return [lo, hi];
  return [(lo - lift * hi) / (1 - lift), hi];
}

export interface VolumeBar {
  readonly x0: number;
  readonly x1: number;
  readonly v: number;
}

/** Volume bars overlapping `[start, end]`, clipped to the visible chart span. */
export function barsInView(
  points: readonly SeriesPoint[],
  periodMs: number,
  start: number,
  end: number,
): VolumeBar[] {
  if (!(periodMs > 0) || end <= start) return [];
  const out: VolumeBar[] = [];
  for (const pt of points) {
    if (pt.t + periodMs <= start || pt.t > end) continue;
    out.push({ x0: Math.max(start, pt.t), x1: Math.min(end, pt.t + periodMs), v: pt.v });
  }
  return out;
}

/** Volume value of the bar covering timestamp `t`, tolerating minor upstream cadence jitter. */
export function barAt(points: readonly SeriesPoint[], periodMs: number, t: number): number | null {
  if (!(periodMs > 0) || points.length === 0) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const pt = points[mid];
    if (!pt) break;
    const next = points[mid + 1];
    const rightEdge =
      next !== undefined
        ? Math.max(pt.t + periodMs, Math.min(next.t, pt.t + periodMs * 2))
        : pt.t + periodMs * 2;
    if (t < pt.t) hi = mid - 1;
    else if (t >= rightEdge) lo = mid + 1;
    else return pt.v;
  }
  return null;
}

function priceAtOrBefore(
  rows: readonly { readonly t: number; readonly c: number }[],
  t: number,
): number | null {
  let lo = 0;
  let hi = rows.length - 1;
  let found: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const row = rows[mid];
    if (!row) break;
    if (row.t <= t) {
      found = row.c;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found ?? rows[0]?.c ?? null;
}

/** Direction of a volume bar (`"up"` if price rose over `[x0, x1]`, `"down"` if it fell). */
export function barDirection(
  rows: readonly { readonly t: number; readonly c: number }[],
  x0: number,
  x1: number,
): "up" | "down" | null {
  const open = priceAtOrBefore(rows, x0);
  const close = priceAtOrBefore(rows, x1);
  if (open === null || close === null) return null;
  return close >= open ? "up" : "down";
}

function formatCompactSig(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const [div, unit] =
    abs >= 1e12
      ? [1e12, "T"]
      : abs >= 1e9
        ? [1e9, "B"]
        : abs >= 1e6
          ? [1e6, "M"]
          : abs >= 1e3
            ? [1e3, "K"]
            : [1, ""];
  const x = abs / div;
  return unit === ""
    ? `${sign}${Math.round(x)}`
    : `${sign}${x.toFixed(x >= 100 ? 0 : x >= 10 ? 1 : 2)}${unit}`;
}

const USD_OVERLAYS: ReadonlySet<OverlayId> = new Set(["marketCap", "volume", "liquidity"]);

/** Compact three-significant-figure formatter for overlay values (`$101.6M`, `2.24M`). */
export function formatOverlay(id: OverlayId, value: number): string {
  return USD_OVERLAYS.has(id) ? `$${formatCompactSig(value)}` : formatCompactSig(value);
}
