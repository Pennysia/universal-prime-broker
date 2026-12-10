/**
 * The report's attribution (design 4.5, decision 0004): CoinGecko's brand-guide wording, linked,
 * placed under the summary cards and under the fills table, chosen by the plan and by the
 * sources of the values on screen. Nothing from CoinGecko on screen, no line. Never wording
 * that implies endorsement.
 */
import type { SourceId } from "@upb/core/model/observed";
import type { FillRow, PlanId } from "@upb/core/model/report";

export interface AttributionLink {
  text: string;
  href: string;
}

export const ATTRIBUTION = {
  dataProvided: { text: "Data provided by CoinGecko", href: "https://www.coingecko.com/en/api" },
  onchainData: {
    text: "On-chain data provided by GeckoTerminal",
    href: "https://www.geckoterminal.com",
  },
  priceData: { text: "Price data by CoinGecko", href: "https://www.coingecko.com" },
} as const satisfies Record<string, AttributionLink>;

/** The sources of the reference values on screen. */
export function rowSources(rows: readonly FillRow[]): SourceId[] {
  const ids = new Set<SourceId>();
  for (const row of rows) {
    if (row.reference !== null) {
      ids.add(row.reference.price.source.id);
      if (row.reference.buyUsd !== null) ids.add(row.reference.buyUsd.source.id);
    }
    if (row.stages.quoteMarket !== null) ids.add(row.stages.quoteMarket.source.id);
  }
  return Array.from(ids);
}

export function reportAttribution(plan: PlanId, sources: readonly SourceId[]): AttributionLink[] {
  const gecko = sources.includes("geckoterminal");
  const coin = sources.includes("coingecko");
  if (plan === "analyst") return gecko || coin ? [ATTRIBUTION.dataProvided] : [];
  const out: AttributionLink[] = [];
  if (gecko) out.push(ATTRIBUTION.onchainData);
  if (coin) out.push(ATTRIBUTION.priceData);
  return out;
}
