/**
 * Pennysia's dotted-matrix sparkline: every grid dot on or beneath the price line is rendered as
 * a zero-length round-cap stroke with non-scaling width so circles stay crisp at any aspect ratio.
 */

import type { ReactNode, Ref } from "react";
import { formatPct } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./DotSpark.module.css";

export const DOT_COLS = 54;
export const DOT_ROWS = 20;
export const DOT_SCALE = 0.7;
export const DOT_LEVELS = 8;
/** Canonical center-to-center dot pitch (CSS px) from All Markets TokenCard (300×88 / 54×20). */
export const DOT_PITCH_X = 5.55;
export const DOT_PITCH_Y = 4.4;
export const DOT_HALO_WIDTH = 13 * DOT_SCALE;
export const DOT_CORE_WIDTH = 6.5 * DOT_SCALE;

export type SparkSize = "card" | "mini" | "hero";

export interface DotGrid {
  readonly cols: number;
  readonly rows: number;
  readonly scale?: number;
}

/** Computes a DotGrid with the exact physical dot spacing and diameter of All Markets TokenCard. */
export function dotGridForBox(widthPx: number, heightPx: number): DotGrid {
  return {
    cols: Math.max(12, Math.round(widthPx / DOT_PITCH_X)),
    rows: Math.max(6, Math.round(heightPx / DOT_PITCH_Y)),
    scale: DOT_SCALE,
  };
}

const DEFAULT_GRID: Readonly<Record<SparkSize, DotGrid>> = {
  card: { cols: DOT_COLS, rows: DOT_ROWS, scale: DOT_SCALE },
  mini: { cols: 28, rows: 12, scale: 0.55 },
  hero: dotGridForBox(960, 150),
};

/** Dot diameter at a depth level: 4.4 px on the line, tapering to 1.4 px at the bottom. */
export function dotSize(level: number): number {
  return 4.4 - (3 * level) / (DOT_LEVELS - 1);
}

/** Dot opacity at a depth level: full on the line, then 34% fading to 5% at the base. */
export function dotOpacity(level: number): number {
  return level === 0 ? 1 : 0.34 - (0.29 * (level - 1)) / (DOT_LEVELS - 2);
}

/** Vertical position in the 300 × 100 box, keeping 10% headroom and 28% floor under the line. */
export function dotY(value: number, lo: number, hi: number): number {
  const span = hi - lo || 1;
  return 10 + (1 - (value - lo) / span) * 62;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface DotFieldResult {
  readonly levels: readonly string[];
  readonly end: { readonly x: number; readonly y: number };
}

/**
 * Computes SVG path strings grouped by depth level (0 = price line, 1..7 = fading dot fill)
 * plus the terminal dot coordinates in a 300 × 100 viewBox.
 */
export function dotField(
  values: readonly number[],
  grid: DotGrid = { cols: DOT_COLS, rows: DOT_ROWS },
  range?: readonly [number, number],
): DotFieldResult {
  const cols = Math.max(2, grid.cols);
  const rows = Math.max(2, grid.rows);

  // Light 3-point moving average smooths single-tick spikes while preserving the trend shape.
  const smooth = values.map((_, i) => {
    const start = Math.max(0, i - 1);
    const stop = Math.min(values.length, i + 2);
    let sum = 0;
    for (let j = start; j < stop; j++) {
      sum += values[j] ?? 0;
    }
    return sum / (stop - start);
  });

  const [lo, hi] = range ?? [Math.min(...smooth), Math.max(...smooth)];
  const yOf = (v: number) => dotY(v, lo, hi);
  const at = (fraction: number): number => {
    const pos = fraction * (smooth.length - 1);
    const idx = Math.floor(pos);
    const a = smooth[idx] ?? 0;
    const b = smooth[Math.min(idx + 1, smooth.length - 1)] ?? a;
    return a + (b - a) * (pos - idx);
  };

  const pitch = 100 / rows;
  const levels: string[] = Array.from({ length: DOT_LEVELS }, () => "");
  let end = { x: 0, y: 0 };

  for (let c = 0; c < cols; c++) {
    const x = round1(((c + 0.5) / cols) * 300);
    const line = yOf(at(c / (cols - 1)));
    const first = Math.max(0, Math.min(rows - 1, Math.ceil((line - pitch / 2) / pitch - 0.5)));

    for (let r = first; r < rows; r++) {
      const y = round1((r + 0.5) * pitch);
      const depth = (r - first - 1) / Math.max(1, rows - 2 - first);
      const level =
        r === first ? 0 : 1 + Math.min(DOT_LEVELS - 2, Math.floor(depth * (DOT_LEVELS - 1)));
      levels[level] = `${levels[level] ?? ""}M${x} ${y}h0`;
    }

    if (c === cols - 1) {
      end = { x, y: round1((first + 0.5) * pitch) };
    }
  }

  return { levels, end };
}

export interface DotSparkProps {
  readonly values: readonly number[] | null | undefined;
  readonly change: number | null | undefined;
  readonly size?: SparkSize | undefined;
  readonly label?: string | undefined;
  readonly grid?: DotGrid | undefined;
  readonly range?: readonly [number, number] | undefined;
  readonly className?: string | undefined;
  readonly svgRef?: Ref<SVGSVGElement> | undefined;
  readonly children?: ReactNode;
}

/** Dotted-matrix sparkline SVG colored green (`--chart-up`) or red (`--chart-down`). */
export function DotSpark({
  values,
  change,
  size = "card",
  label,
  grid,
  range,
  className,
  svgRef,
  children,
}: DotSparkProps) {
  const finiteValues = values ? values.filter((v) => Number.isFinite(v)) : null;
  if (!finiteValues || finiteValues.length < 2) {
    const emptyLabel = label ? `${label}: chart unavailable` : "Chart unavailable";
    return (
      <span
        className={cx(styles["empty"], styles[size], className)}
        role="img"
        aria-label={emptyLabel}
        title="Chart unavailable"
      >
        <span className={styles["emptyInner"]}>
          <span className={styles["emptyTrack"]} aria-hidden="true" />
          {size !== "mini" ? <span className={styles["emptyPill"]}>Chart unavailable</span> : null}
        </span>
      </span>
    );
  }

  const activeGrid = grid ?? DEFAULT_GRID[size];
  const color = (change ?? 0) >= 0 ? "var(--chart-up)" : "var(--chart-down)";
  const { levels, end } = dotField(finiteValues, activeGrid, range);
  const scale = activeGrid.scale ?? 1;
  const spoken = label ?? `Trend ${change == null ? "unknown" : formatPct(change)}`;

  return (
    <svg
      ref={svgRef}
      className={cx(styles["spark"], styles[size], className)}
      viewBox="0 0 300 100"
      preserveAspectRatio="none"
      role="img"
      aria-label={spoken}
    >
      {children}
      {levels.map((d, i) =>
        d ? (
          <path
            // Fixed depth-level slots 0..DOT_LEVELS-1.
            // biome-ignore lint/suspicious/noArrayIndexKey: depth levels are fixed slots.
            key={i}
            d={d}
            stroke={color}
            strokeWidth={dotSize(i) * scale}
            strokeOpacity={dotOpacity(i)}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : null,
      )}
      <path
        d={`M${end.x} ${end.y}h0`}
        stroke={color}
        strokeWidth={13 * scale}
        strokeOpacity={0.22}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={`M${end.x} ${end.y}h0`}
        stroke={color}
        strokeWidth={6.5 * scale}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
