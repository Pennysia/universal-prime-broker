/**
 * The report's attribution (design 4.5, decision 0004): the server words and links the lines
 * (meta's `where: "report"` lines, one source of truth for the brand guide's wording); the web
 * places them under the summary cards and under the fills table, and only when a market
 * reference is on screen. Nothing from CoinGecko on screen, no line.
 */
import type { AttributionLine } from "@upb/core/contract/meta";
import type { FillRow } from "@upb/core/model/report";

/** Meta's report lines, when at least one row shows a market reference. */
export function reportAttribution(
  lines: readonly AttributionLine[] | null,
  rows: readonly FillRow[],
): AttributionLine[] {
  if (lines === null || !rows.some((row) => row.reference !== null)) return [];
  return lines.filter((line) => line.where === "report");
}
