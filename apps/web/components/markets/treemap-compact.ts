/**
 * Mobile-adaptive treemap curation so every visible tile on narrow viewports (< 560px)
 * has enough area to display its token symbol clearly without blank color blocks.
 */
import type { HealthMapGroup, HealthMapMetric } from "./health-types";

export const MOBILE_TREEMAP_MAX_W = 560;
const MOBILE_MULTI_GROUP_LIMITS = [5, 3, 2, 2, 2] as const;
const MOBILE_SINGLE_GROUP_LIMIT = 12;

const tokenMetricValue = (t: HealthMapGroup["tokens"][number], metric: HealthMapMetric): number => {
  const v = metric === "volume" ? t.volume24hUsd : t.marketCapUsd;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : -1;
};

const groupMetricValue = (g: HealthMapGroup, metric: HealthMapMetric): number =>
  metric === "volume" ? g.volume24hUsd : g.marketCapUsd;

/** Curates groups and per-group token counts for narrow screens so every tile stays legible. */
export function curateCompactGroups(
  groups: readonly HealthMapGroup[],
  options: { readonly singleCategory: boolean; readonly metric?: HealthMapMetric },
): readonly HealthMapGroup[] {
  const metric = options.metric ?? "marketCap";
  if (options.singleCategory) {
    const first = groups[0];
    if (first === undefined) return [];
    const tokens = [...first.tokens]
      .sort((a, b) => tokenMetricValue(b, metric) - tokenMetricValue(a, metric))
      .slice(0, MOBILE_SINGLE_GROUP_LIMIT);
    return tokens.length > 0 ? [{ ...first, tokens }] : [];
  }

  return [...groups]
    .filter((g) => g.tokens.length > 0)
    .sort((a, b) => groupMetricValue(b, metric) - groupMetricValue(a, metric))
    .slice(0, MOBILE_MULTI_GROUP_LIMITS.length)
    .map((g, idx) => {
      const cap = MOBILE_MULTI_GROUP_LIMITS[idx] ?? 2;
      const tokens = [...g.tokens]
        .sort((a, b) => tokenMetricValue(b, metric) - tokenMetricValue(a, metric))
        .slice(0, cap);
      return { ...g, tokens };
    })
    .filter((g) => g.tokens.length > 0);
}

/** Selects treemap groups for a segment tab (`"all"` or one sector) with mobile density curation. */
export function selectHeroHealthGroups(
  allGroups: readonly HealthMapGroup[],
  activeSegment: string,
  compact: boolean,
  desktopFallback: (groups: readonly HealthMapGroup[]) => readonly HealthMapGroup[],
): readonly HealthMapGroup[] {
  const found = activeSegment === "all" ? undefined : allGroups.find((g) => g.id === activeSegment);
  if (found === undefined) {
    return compact
      ? curateCompactGroups(allGroups, { singleCategory: false })
      : desktopFallback(allGroups);
  }
  if (compact) return curateCompactGroups([found], { singleCategory: true });
  const tokens = [...found.tokens]
    .sort((a, b) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1))
    .slice(0, 20);
  return tokens.length > 0 ? [{ ...found, tokens }] : [];
}

/** Formats a symbol to fit compact treemap tiles cleanly without disappearing into a blank box. */
export function fitTileSymbol(symbol: string, width: number, height: number): string | null {
  if (width < 22 || height < 14) return null;
  const maxChars = Math.max(2, Math.floor((width - 4) / 5.4));
  if (symbol.length <= maxChars) return symbol;
  if (maxChars <= 3) return symbol.slice(0, maxChars);
  return `${symbol.slice(0, maxChars - 1)}…`;
}
