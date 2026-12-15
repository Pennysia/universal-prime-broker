/**
 * Pure, dependency-free Bruls-Huizing-van Wijk squarified treemap layout for the
 * Market Health Terminal. Produces exact non-overlapping SVG coordinates for outer
 * sector/submarket groups and inner token tiles, plus label tiers and color tones.
 */

export type TreemapMetric = "marketCap" | "volume";
export type TreemapChangeWindow = "1h" | "24h" | "7d";
export type TreemapLabelTier = "lg" | "md" | "sm" | "none";
export type TreemapTone = `${"up" | "down"}${1 | 2 | 3 | 4}` | "flat";

export interface TreemapRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TreemapTokenInput {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly change1hPct?: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct?: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
}

export interface TreemapGroupInput<T extends TreemapTokenInput = TreemapTokenInput> {
  readonly id: string;
  readonly name: string;
  readonly change24hPct: number | null;
  readonly marketCapUsd: number;
  readonly volume24hUsd: number;
  readonly tokens: readonly T[];
}

export interface MarketMapLayoutOptions {
  readonly width: number;
  readonly height: number;
  readonly metric?: TreemapMetric;
  readonly changeWindow?: TreemapChangeWindow;
  readonly groupHeaderH?: number;
  readonly groupGap?: number;
  readonly tileGap?: number;
}

export interface TreemapTileLayout<T extends TreemapTokenInput = TreemapTokenInput>
  extends TreemapRect {
  readonly token: T;
  readonly weight: number;
  readonly changePct: number | null;
  readonly labelTier: TreemapLabelTier;
  readonly tone: TreemapTone;
}

export interface TreemapGroupLayout<
  G extends TreemapGroupInput<TreemapTokenInput> = TreemapGroupInput<TreemapTokenInput>,
  T extends TreemapTokenInput = G["tokens"][number],
> extends TreemapRect {
  readonly group: G;
  readonly weight: number;
  readonly headerHeight: number;
  readonly tone: TreemapTone;
  readonly tiles: readonly TreemapTileLayout<T>[];
}

export interface WeightedItem<T> {
  readonly item: T;
  readonly weight: number;
}

export interface SquarifiedBox<T> extends TreemapRect {
  readonly item: T;
  readonly weight: number;
}

const EPS = 1e-6;
/** Power-scale exponent used for visual treemap area damping (Finviz/Coin360 style). */
export const TREEMAP_WEIGHT_EXPONENT = 0.56;

const isPos = (n: number | null | undefined): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
const nonNeg = (n: number | undefined, fallback: number): number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : fallback;
const dampedWeight = (raw: number): number => raw ** TREEMAP_WEIGHT_EXPONENT;

/** Maps a percentage change into a 9-step diverging market heat tone. */
export function treemapTone(changePct: number | null | undefined): TreemapTone {
  if (typeof changePct !== "number" || !Number.isFinite(changePct)) return "flat";
  const abs = Math.abs(changePct);
  if (abs < 0.05) return "flat";
  const level: 1 | 2 | 3 | 4 = abs >= 7 ? 4 : abs >= 3.5 ? 3 : abs >= 1.5 ? 2 : 1;
  return changePct > 0 ? `up${level}` : `down${level}`;
}

/** True for mild +/- pastel tiles that use dark text in light mode and light text in dark mode. */
export const isSoftTreemapTone = (tone: TreemapTone): boolean => tone === "up1" || tone === "down1";

/** Chooses how much typography fits cleanly inside a laid-out tile rectangle. */
export function treemapLabelTier(width: number, height: number): TreemapLabelTier {
  if (width >= 116 && height >= 64) return "lg";
  if (width >= 68 && height >= 40) return "md";
  if (width >= 38 && height >= 22) return "sm";
  return "none";
}

function tokenChangePct(token: TreemapTokenInput, window: TreemapChangeWindow): number | null {
  const raw =
    window === "1h" ? token.change1hPct : window === "7d" ? token.change7dPct : token.change24hPct;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function worstAspect(areas: readonly number[], rowSum: number, side: number): number {
  const maxArea = areas[0] ?? 0;
  const minArea = areas[areas.length - 1] ?? 0;
  if (rowSum <= 0 || side <= 0 || minArea <= 0) return Number.POSITIVE_INFINITY;
  const s2 = side * side;
  const r2 = rowSum * rowSum;
  return Math.max((s2 * maxArea) / r2, r2 / (s2 * minArea));
}

function insetRect(rect: TreemapRect, bounds: TreemapRect, gap: number): TreemapRect {
  if (gap <= 0) return rect;
  const h = gap / 2;
  const padL = rect.x <= bounds.x + EPS ? 0 : Math.min(h, rect.width / 2);
  const padR =
    rect.x + rect.width >= bounds.x + bounds.width - EPS ? 0 : Math.min(h, rect.width / 2);
  const padT = rect.y <= bounds.y + EPS ? 0 : Math.min(h, rect.height / 2);
  const padB =
    rect.y + rect.height >= bounds.y + bounds.height - EPS ? 0 : Math.min(h, rect.height / 2);
  return {
    x: rect.x + padL,
    y: rect.y + padT,
    width: Math.max(0, rect.width - padL - padR),
    height: Math.max(0, rect.height - padT - padB),
  };
}

/** Partitions `bounds` using the Bruls-Huizing-van Wijk squarified treemap algorithm. */
export function squarify<T>(
  items: readonly WeightedItem<T>[],
  bounds: TreemapRect,
): readonly SquarifiedBox<T>[] {
  if (!isPos(bounds.width) || !isPos(bounds.height)) return [];
  const valid = items.filter((e) => isPos(e.weight)).sort((a, b) => b.weight - a.weight);
  if (valid.length === 0) return [];
  let total = 0;
  for (const e of valid) total += e.weight;
  if (!isPos(total)) return [];

  const scale = (bounds.width * bounds.height) / total;
  const scaled = valid.map((e) => ({ item: e.item, weight: e.weight, area: e.weight * scale }));
  const out: SquarifiedBox<T>[] = [];
  let { x: rx, y: ry, width: rw, height: rh } = bounds;
  let idx = 0;

  while (idx < scaled.length && rw > EPS && rh > EPS) {
    const shortSide = Math.min(rw, rh);
    const row: typeof scaled = [];
    const areas: number[] = [];
    let rowSum = 0;

    while (idx < scaled.length) {
      const next = scaled[idx];
      if (!next) break;
      if (row.length === 0) {
        row.push(next);
        areas.push(next.area);
        rowSum = next.area;
        idx += 1;
        continue;
      }
      const prevWorst = worstAspect(areas, rowSum, shortSide);
      areas.push(next.area);
      if (worstAspect(areas, rowSum + next.area, shortSide) <= prevWorst + EPS) {
        row.push(next);
        rowSum += next.area;
        idx += 1;
      } else {
        areas.pop();
        break;
      }
    }

    const last = idx >= scaled.length;
    if (rw >= rh) {
      const colW = last ? rw : Math.min(rw, rowSum / rh);
      let cy = ry;
      for (let i = 0; i < row.length; i++) {
        const e = row[i];
        if (!e) continue;
        const rem = ry + rh - cy;
        const h = i === row.length - 1 ? rem : Math.min(rem, (e.area / rowSum) * rh);
        out.push({ item: e.item, weight: e.weight, x: rx, y: cy, width: colW, height: h });
        cy += h;
      }
      rx += colW;
      rw = Math.max(0, rw - colW);
    } else {
      const rowH = last ? rh : Math.min(rh, rowSum / rw);
      let cx = rx;
      for (let i = 0; i < row.length; i++) {
        const e = row[i];
        if (!e) continue;
        const rem = rx + rw - cx;
        const w = i === row.length - 1 ? rem : Math.min(rem, (e.area / rowSum) * rw);
        out.push({ item: e.item, weight: e.weight, x: cx, y: ry, width: w, height: rowH });
        cx += w;
      }
      ry += rowH;
      rh = Math.max(0, rh - rowH);
    }
  }
  return out;
}

/**
 * Computes the 2-level squarified treemap layout for sector/submarket groups and their
 * underlying token tiles. Fails closed to `[]` on empty, invalid, or zero-weight inputs.
 */
export function layoutMarketMap<
  G extends TreemapGroupInput<TreemapTokenInput>,
  T extends TreemapTokenInput = G["tokens"][number],
>(groups: readonly G[], options: MarketMapLayoutOptions): readonly TreemapGroupLayout<G, T>[] {
  if (!isPos(options.width) || !isPos(options.height) || groups.length === 0) return [];
  const metric: TreemapMetric = options.metric ?? "marketCap";
  const changeWindow: TreemapChangeWindow = options.changeWindow ?? "24h";
  const groupHeaderH = nonNeg(options.groupHeaderH, 20);
  const groupGap = nonNeg(options.groupGap, 4);
  const tileGap = nonNeg(options.tileGap, 2);

  const weightedGroups: WeightedItem<{
    readonly group: G;
    readonly rawSum: number;
    readonly tokens: readonly WeightedItem<{ readonly token: T; readonly rawWeight: number }>[];
  }>[] = [];
  for (const group of groups) {
    const weightedTokens: WeightedItem<{ readonly token: T; readonly rawWeight: number }>[] = [];
    let dampedSum = 0;
    let rawSum = 0;
    for (const token of group.tokens as readonly T[]) {
      const raw = metric === "volume" ? token.volume24hUsd : token.marketCapUsd;
      if (!isPos(raw)) continue;
      const layoutW = dampedWeight(raw);
      if (!isPos(layoutW)) continue;
      weightedTokens.push({ item: { token, rawWeight: raw }, weight: layoutW });
      dampedSum += layoutW;
      rawSum += raw;
    }
    if (weightedTokens.length > 0 && isPos(dampedSum)) {
      weightedGroups.push({
        item: { group, rawSum, tokens: weightedTokens },
        weight: dampedSum,
      });
    }
  }
  if (weightedGroups.length === 0) return [];

  const outer: TreemapRect = { x: 0, y: 0, width: options.width, height: options.height };
  const results: TreemapGroupLayout<G, T>[] = [];

  for (const gBox of squarify(weightedGroups, outer)) {
    const rect = insetRect(gBox, outer, groupGap);
    if (rect.width <= EPS || rect.height <= EPS) continue;
    const headerHeight = groupHeaderH > 0 && rect.height >= groupHeaderH + 8 ? groupHeaderH : 0;
    const inner: TreemapRect = {
      x: rect.x,
      y: rect.y + headerHeight,
      width: rect.width,
      height: Math.max(0, rect.height - headerHeight),
    };
    const tiles: TreemapTileLayout<T>[] = [];
    for (const tBox of squarify(gBox.item.tokens, inner)) {
      const tRect = insetRect(tBox, inner, tileGap);
      if (tRect.width <= EPS || tRect.height <= EPS) continue;
      const changePct = tokenChangePct(tBox.item.token, changeWindow);
      tiles.push({
        ...tRect,
        token: tBox.item.token,
        weight: tBox.item.rawWeight,
        changePct,
        labelTier: treemapLabelTier(tRect.width, tRect.height),
        tone: treemapTone(changePct),
      });
    }
    results.push({
      ...rect,
      group: gBox.item.group,
      weight: gBox.item.rawSum,
      headerHeight,
      tone: treemapTone(gBox.item.group.change24hPct),
      tiles,
    });
  }
  return results;
}
