/**
 * Pure screen-space LED dot-matrix geometry for `/t/[symbol]` price & market-cap charts:
 * shares the exact 8-level dot diameter, opacity curve, and pitch proportions of All Markets
 * `TokenCard` (`DotSpark`).
 */

import { DOT_LEVELS, DOT_PITCH_X, DOT_SCALE, dotOpacity, dotSize } from "../../visuals/DotSpark";

export const PIXEL_DOT_LEVELS = DOT_LEVELS;

export interface PixelPoint {
  readonly x: number;
  readonly y: number;
}

export interface PixelPlotBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PixelDotField {
  readonly levels: readonly string[];
  readonly end: PixelPoint | null;
}

/** Opacity per depth level matching All Markets TokenCard (1.0 on curve, 0.34 -> 0.05 fill). */
export function pixelDotOpacity(level: number): number {
  return Math.round(dotOpacity(Math.max(0, level)) * 100) / 100;
}

/** Physical CSS-px dot diameter per depth level matching All Markets TokenCard (3.08px -> 0.98px). */
export function pixelDotWidth(level: number): number {
  return Math.round(dotSize(Math.max(0, level)) * DOT_SCALE * 100) / 100;
}

/** Maps a grid row beneath `firstRow` into a depth bucket `0..levels-1`. */
export function dotDepthLevel(
  row: number,
  firstRow: number,
  totalRows: number,
  levels = PIXEL_DOT_LEVELS,
): number {
  if (row === firstRow) return 0;
  const span = Math.max(1, totalRows - 2 - firstRow);
  const ratio = (row - firstRow - 1) / span;
  return 1 + Math.min(levels - 2, Math.floor(ratio * (levels - 1)));
}

/**
 * Generates zero-length SVG stroke paths (`M x y h 0`) grouped by depth level across a
 * `pitchX × pitchY` viewBox grid inside `box`. Columns outside `[first.x, last.x]` remain empty.
 */
export function buildPixelDotField(
  points: readonly PixelPoint[],
  box: PixelPlotBox,
  pitchX = DOT_PITCH_X,
  pitchY = pitchX,
): PixelDotField {
  const levels: string[] = Array.from({ length: PIXEL_DOT_LEVELS }, () => "");
  const cols = Math.floor(box.width / pitchX);
  const rows = Math.floor(box.height / pitchY);
  if (points.length < 2 || cols < 1 || rows < 1) return { levels, end: null };

  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return { levels, end: null };

  let seg = 0;
  let end: PixelPoint | null = null;

  for (let c = 0; c < cols; c += 1) {
    const x = box.x + (c + 0.5) * pitchX;
    if (x < first.x || x > last.x) continue;

    while (seg < points.length - 2) {
      const nextPt = points[seg + 1];
      if (!nextPt || nextPt.x >= x) break;
      seg += 1;
    }

    let sumY = 0;
    let count = 0;
    for (let i = Math.max(0, seg - 1); i < points.length; i += 1) {
      const pt = points[i];
      if (!pt || pt.x > x + pitchX / 2) break;
      if (pt.x >= x - pitchX / 2) {
        sumY += pt.y;
        count += 1;
      }
    }

    const a = points[seg] ?? first;
    const b = points[seg + 1] ?? last;
    const frac = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x);
    const curveY = count > 0 ? sumY / count : a.y + (b.y - a.y) * frac;
    const topRow = Math.min(rows - 1, Math.max(0, Math.round((curveY - box.y) / pitchY - 0.5)));
    const px = x.toFixed(1);

    for (let r = topRow; r < rows; r += 1) {
      const py = (box.y + (r + 0.5) * pitchY).toFixed(1);
      const bucket = dotDepthLevel(r, topRow, rows);
      levels[bucket] = `${levels[bucket] ?? ""}M${px} ${py}h0`;
    }
    end = { x, y: box.y + (topRow + 0.5) * pitchY };
  }

  return { levels, end };
}
