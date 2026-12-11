/**
 * Pure screen-space LED dot-matrix geometry for `/t/[symbol]` price & market-cap charts:
 * renders an 8-level brightness/size field on a fixed 6px square pitch beneath the active curve.
 */

export const PIXEL_DOT_LEVELS = 8;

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

/** Opacity per depth level (0 = bright curve line, 1..7 = soft LED fade to baseline). */
export function pixelDotOpacity(level: number): number {
  if (level <= 0) return 1;
  const k = (level - 1) / Math.max(1, PIXEL_DOT_LEVELS - 2);
  return Math.round((0.38 - k * 0.3) * 100) / 100;
}

/** Stroke width (dot diameter) per depth level on a 6px pitch. */
export function pixelDotWidth(level: number): number {
  if (level <= 0) return 3.6;
  const k = (level - 1) / Math.max(1, PIXEL_DOT_LEVELS - 2);
  return Math.round((2.6 - k * 0.9) * 10) / 10;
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
 * Generates zero-length SVG stroke paths (`M x y h 0`) grouped by depth level across a square
 * `pitch`-pixel grid inside `box`. Columns outside `[first.x, last.x]` remain empty.
 */
export function buildPixelDotField(
  points: readonly PixelPoint[],
  box: PixelPlotBox,
  pitch = 6,
): PixelDotField {
  const levels: string[] = Array.from({ length: PIXEL_DOT_LEVELS }, () => "");
  const cols = Math.floor(box.width / pitch);
  const rows = Math.floor(box.height / pitch);
  if (points.length < 2 || cols < 1 || rows < 1) return { levels, end: null };

  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return { levels, end: null };

  let seg = 0;
  let end: PixelPoint | null = null;

  for (let c = 0; c < cols; c += 1) {
    const x = box.x + (c + 0.5) * pitch;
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
      if (!pt || pt.x > x + pitch / 2) break;
      if (pt.x >= x - pitch / 2) {
        sumY += pt.y;
        count += 1;
      }
    }

    const a = points[seg] ?? first;
    const b = points[seg + 1] ?? last;
    const frac = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x);
    const curveY = count > 0 ? sumY / count : a.y + (b.y - a.y) * frac;
    const topRow = Math.min(rows - 1, Math.max(0, Math.round((curveY - box.y) / pitch - 0.5)));
    const px = x.toFixed(1);

    for (let r = topRow; r < rows; r += 1) {
      const py = (box.y + (r + 0.5) * pitch).toFixed(1);
      const bucket = dotDepthLevel(r, topRow, rows);
      levels[bucket] = `${levels[bucket] ?? ""}M${px} ${py}h0`;
    }
    end = { x, y: box.y + (topRow + 0.5) * pitch };
  }

  return { levels, end };
}
