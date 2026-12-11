import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import type { AttributionLine } from "@upb/core/contract/meta";
import { base58Encode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import { reportAttribution } from "../../lib/report/attribution";
import { decodeRow, unpricedRow } from "../../lib/report/testing";
import { structure } from "../../lib/ui/testing";
import { ReportAttribution } from "./ReportAttribution";

const priced = decodeRow(FILL_ROW_EXAMPLE);
const unpriced = unpricedRow(priced, base58Encode(new Uint8Array(64).fill(2)), "no_pool");

/** Meta's lines, as the server words them (here: an Analyst server). */
const META_LINES: AttributionLine[] = [
  { text: "Data provided by CoinGecko", href: "https://www.coingecko.com/en/api", where: "trade" },
  { text: "Data provided by CoinGecko", href: "https://www.coingecko.com/en/api", where: "report" },
  { text: "Powered by CoinGecko API", href: "https://www.coingecko.com/en/api/", where: "footer" },
];

describe("report attribution", () => {
  it("uses meta's report lines as they are when a reference is on screen", () => {
    expect(reportAttribution(META_LINES, [unpriced, priced])).toEqual([META_LINES[1]]);
  });

  it("has no line without a reference on screen or before meta answers", () => {
    expect(reportAttribution(META_LINES, [unpriced])).toEqual([]);
    expect(reportAttribution(META_LINES, [])).toEqual([]);
    expect(reportAttribution(null, [priced])).toEqual([]);
  });

  it("does not credit a quote-time market price the report never shows", () => {
    const quoteOnly = {
      ...unpriced,
      stages: { ...unpriced.stages, quoteMarket: priced.stages.quoteMarket },
    };
    expect(quoteOnly.stages.quoteMarket).not.toBeNull();
    expect(reportAttribution(META_LINES, [quoteOnly])).toEqual([]);
  });

  it("renders the lines linked, opening a new tab safely", () => {
    expect(structure(<ReportAttribution links={reportAttribution(META_LINES, [priced])} />)).toBe(
      '<link rel="preload" as="image" href="/brand/coingecko-api.svg"/><p><span><span>Data powered by</span><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer" title="Data provided by CoinGecko"><img src="/brand/coingecko-api.svg" alt="CoinGecko API" width="1000" height="182"/></a></span></p>',
    );
  });

  it("renders nothing when nothing from CoinGecko is on screen", () => {
    expect(structure(<ReportAttribution links={[]} />)).toBe("");
  });
});
