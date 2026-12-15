/**
 * Pure interactive timeframe slicing, daily bucket alignment, and 1:1 SVG plot geometry
 * for the Macro Cycle Regime terminal chart (Global Market Cap, Global Volume, Fear & Greed).
 */
import type { FearGreedPointWire, GlobalCapPointWire } from "./macro-regime-types";

export type MacroTimeframe = "7d" | "14d" | "30d";

export interface MacroDayPoint {
  readonly ts: number;
  readonly dateLabel: string;
  readonly mcapUsd: number | null;
  readonly volumeUsd: number | null;
  readonly fearGreed: number | null;
  readonly sentiment: string | null;
}

export interface MacroPeriodStats {
  readonly changePct: number | null;
  readonly mcapHigh: number | null;
  readonly mcapLow: number | null;
  readonly avgFearGreed: number | null;
}

export interface MacroPlotPoint {
  readonly index: number;
  readonly x: number;
  readonly mcapY: number | null;
  readonly fgY: number | null;
  readonly day: MacroDayPoint;
}

export interface MacroVolBar {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface InteractiveMacroPlot {
  readonly width: number;
  readonly height: number;
  readonly points: readonly MacroPlotPoint[];
  readonly mcapLinePath: string | null;
  readonly mcapAreaPath: string | null;
  readonly fgLinePath: string | null;
  readonly volBars: readonly MacroVolBar[];
  readonly mcapTicks: readonly number[];
  readonly xLabels: readonly string[];
  readonly stats: MacroPeriodStats;
}

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatShortUtcDate(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return `${MONTHS[d.getUTCMonth()] ?? ""} ${d.getUTCDate()}`;
}

function dayKey(ts: number): number {
  return Math.floor(ts / DAY_MS);
}

/** Merges Market Cap, Volume, and Fear & Greed feeds into aligned daily buckets and slices by timeframe. */
export function buildMacroDays(
  mcapPoints: readonly GlobalCapPointWire[],
  volumes: readonly GlobalCapPointWire[],
  fgPoints: readonly FearGreedPointWire[],
  timeframe: MacroTimeframe,
): readonly MacroDayPoint[] {
  const map = new Map<
    number,
    {
      ts: number;
      mcapUsd: number | null;
      volumeUsd: number | null;
      fearGreed: number | null;
      sentiment: string | null;
    }
  >();

  const ensure = (ts: number) => {
    const k = dayKey(ts);
    let entry = map.get(k);
    if (entry === undefined) {
      entry = { ts, mcapUsd: null, volumeUsd: null, fearGreed: null, sentiment: null };
      map.set(k, entry);
    } else if (ts > entry.ts) {
      entry.ts = ts;
    }
    return entry;
  };

  for (const p of mcapPoints) {
    if (Number.isFinite(p.ts) && Number.isFinite(p.value) && p.value > 0) {
      ensure(p.ts).mcapUsd = p.value;
    }
  }
  for (const v of volumes) {
    if (Number.isFinite(v.ts) && Number.isFinite(v.value) && v.value > 0) {
      ensure(v.ts).volumeUsd = v.value;
    }
  }
  for (const f of fgPoints) {
    if (Number.isFinite(f.ts) && Number.isFinite(f.value)) {
      const e = ensure(f.ts);
      e.fearGreed = Math.max(0, Math.min(100, f.value));
      e.sentiment = f.sentiment;
    }
  }

  const all = [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(
      ([, v]): MacroDayPoint => ({
        ts: v.ts,
        dateLabel: formatShortUtcDate(v.ts),
        mcapUsd: v.mcapUsd,
        volumeUsd: v.volumeUsd,
        fearGreed: v.fearGreed,
        sentiment: v.sentiment,
      }),
    );

  if (all.length === 0) return [];
  const limitDays = timeframe === "7d" ? 7 : timeframe === "14d" ? 14 : 30;
  const maxTs = all[all.length - 1]?.ts ?? 0;
  const cutoff = maxTs - limitDays * DAY_MS;
  const sliced = all.filter((d) => d.ts >= cutoff);
  return sliced.length >= 2 ? sliced : all;
}

function toLinePath(coords: readonly (readonly [number, number])[]): string | null {
  if (coords.length < 2) return null;
  return coords
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
}

/** Builds crisp 1:1 pixel-space SVG paths, volume bars, and HTML axis ticks for the interactive chart. */
export function buildInteractiveMacroPlot(
  days: readonly MacroDayPoint[],
  width: number,
  height: number,
): InteractiveMacroPlot {
  const safeW = Math.max(240, Math.round(width));
  const safeH = Math.max(140, Math.round(height));
  const padX = 8;
  const padTop = 10;
  const padBottom = 8;
  const plotW = safeW - padX * 2;
  const plotH = safeH - padTop - padBottom;

  const mcapVals = days.map((d) => d.mcapUsd).filter((v): v is number => v !== null);
  const fgVals = days.map((d) => d.fearGreed).filter((v): v is number => v !== null);
  const volVals = days.map((d) => d.volumeUsd).filter((v): v is number => v !== null);

  const mcapHigh = mcapVals.length > 0 ? Math.max(...mcapVals) : null;
  const mcapLow = mcapVals.length > 0 ? Math.min(...mcapVals) : null;
  const firstMcap = mcapVals[0] ?? null;
  const lastMcap = mcapVals.at(-1) ?? null;
  const changePct =
    firstMcap !== null && lastMcap !== null && firstMcap > 0
      ? ((lastMcap - firstMcap) / firstMcap) * 100
      : null;
  const avgFearGreed =
    fgVals.length > 0 ? fgVals.reduce((acc, v) => acc + v, 0) / fgVals.length : null;

  let loBound = 0;
  let hiBound = 1;
  let mcapTicks: number[] = [];
  if (mcapLow !== null && mcapHigh !== null) {
    const pad = mcapHigh > mcapLow ? (mcapHigh - mcapLow) * 0.12 : Math.max(mcapLow * 0.05, 1);
    loBound = Math.max(0, mcapLow - pad);
    hiBound = mcapHigh + pad;
    const step = (hiBound - loBound) / 3;
    mcapTicks = [hiBound, hiBound - step, hiBound - step * 2, loBound];
  }

  const maxVol = volVals.length > 0 ? Math.max(...volVals) : 0;
  const volMaxH = plotH * 0.26;
  const n = days.length;
  const xOf = (idx: number) => (n <= 1 ? padX + plotW / 2 : padX + (idx / (n - 1)) * plotW);
  const yMcap = (val: number) =>
    padTop + plotH - ((val - loBound) / Math.max(hiBound - loBound, 1)) * plotH;
  const yFg = (val: number) => padTop + plotH - (val / 100) * plotH;

  const mcapCoords: [number, number][] = [];
  const fgCoords: [number, number][] = [];
  const volBars: MacroVolBar[] = [];
  const barW = Math.max(3, Math.min(14, plotW / Math.max(n * 1.8, 1)));

  const points: MacroPlotPoint[] = days.map((day, index) => {
    const x = xOf(index);
    const mY = day.mcapUsd !== null ? yMcap(day.mcapUsd) : null;
    const fY = day.fearGreed !== null ? yFg(day.fearGreed) : null;
    if (mY !== null) mcapCoords.push([x, mY]);
    if (fY !== null) fgCoords.push([x, fY]);
    if (day.volumeUsd !== null && maxVol > 0) {
      const h = Math.max(2, (day.volumeUsd / maxVol) * volMaxH);
      volBars.push({
        index,
        x: Math.max(padX, Math.min(safeW - padX - barW, x - barW / 2)),
        y: padTop + plotH - h,
        width: barW,
        height: h,
      });
    }
    return { index, x, mcapY: mY, fgY: fY, day };
  });

  const mcapLinePath = toLinePath(mcapCoords);
  const firstCoord = mcapCoords[0];
  const lastCoord = mcapCoords.at(-1);
  const mcapAreaPath =
    mcapLinePath !== null && firstCoord !== undefined && lastCoord !== undefined
      ? `${mcapLinePath} L${lastCoord[0].toFixed(1)},${(padTop + plotH).toFixed(1)} L${firstCoord[0].toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : null;
  const fgLinePath = toLinePath(fgCoords);

  const tickCount = Math.min(5, n);
  const xLabels: string[] = [];
  if (tickCount >= 2) {
    for (let i = 0; i < tickCount; i++) {
      const idx = Math.round((i / (tickCount - 1)) * (n - 1));
      const lbl = days[idx]?.dateLabel;
      if (lbl !== undefined) xLabels.push(lbl);
    }
  } else if (n === 1 && days[0] !== undefined) {
    xLabels.push(days[0].dateLabel);
  }

  return {
    width: safeW,
    height: safeH,
    points,
    mcapLinePath,
    mcapAreaPath,
    fgLinePath,
    volBars,
    mcapTicks,
    xLabels,
    stats: { changePct, mcapHigh, mcapLow, avgFearGreed },
  };
}
