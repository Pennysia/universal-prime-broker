import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import { base58Encode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import { reportAttribution, rowSources } from "../../lib/report/attribution";
import { decodeRow, unpricedRow } from "../../lib/report/testing";
import { structure } from "../../lib/ui/testing";
import { ReportAttribution } from "./ReportAttribution";

const upb = decodeRow(FILL_ROW_EXAMPLE);
const unpriced = unpricedRow(upb, base58Encode(new Uint8Array(64).fill(2)), "no_pool");

describe("report attribution", () => {
  it("collects the sources of the values on screen", () => {
    expect(rowSources([upb]).sort()).toEqual(["coingecko", "geckoterminal"]);
    expect(rowSources([unpriced])).toEqual([]);
  });

  it.each([
    ["keyless", ["geckoterminal"], ["On-chain data provided by GeckoTerminal"]],
    ["demo", ["geckoterminal"], ["On-chain data provided by GeckoTerminal"]],
    [
      "keyless",
      ["geckoterminal", "coingecko"],
      ["On-chain data provided by GeckoTerminal", "Price data by CoinGecko"],
    ],
    ["analyst", ["geckoterminal"], ["Data provided by CoinGecko"]],
    ["analyst", ["geckoterminal", "coingecko"], ["Data provided by CoinGecko"]],
    ["keyless", [], []],
    ["analyst", [], []],
  ] as const)("%s with %j", (plan, sources, texts) => {
    expect(reportAttribution(plan, sources).map((l) => l.text)).toEqual(texts);
  });

  it("links keyless to GeckoTerminal and Analyst to the CoinGecko API page", () => {
    expect(
      structure(<ReportAttribution links={reportAttribution("keyless", ["geckoterminal"])} />),
    ).toBe(
      '<p><a href="https://www.geckoterminal.com" target="_blank" rel="noopener noreferrer">On-chain data provided by GeckoTerminal</a></p>',
    );
    expect(
      structure(<ReportAttribution links={reportAttribution("analyst", ["geckoterminal"])} />),
    ).toBe(
      '<p><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">Data provided by CoinGecko</a></p>',
    );
  });

  it("renders nothing when nothing from CoinGecko is on screen", () => {
    expect(structure(<ReportAttribution links={[]} />)).toBe("");
  });
});
