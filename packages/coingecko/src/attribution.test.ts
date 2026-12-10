import type { SourceId } from "@upb/core/model/observed";
import type { PlanId } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { attributionFor, drawerAttribution, WORDING } from "./attribution";

const FOOTER = {
  text: "Powered by CoinGecko API",
  href: "https://www.coingecko.com/en/api/",
  where: "footer",
};
const CG = { text: "Price data by CoinGecko", href: "https://www.coingecko.com", where: "trade" };
const GT_TRADE = {
  text: "Source: GeckoTerminal",
  href: "https://www.geckoterminal.com",
  where: "trade",
};
const GT_REPORT = {
  text: "On-chain data provided by GeckoTerminal",
  href: "https://www.geckoterminal.com",
  where: "report",
};
const PAID = (where: string) => ({
  text: "Data provided by CoinGecko",
  href: "https://www.coingecko.com/en/api",
  where,
});

describe("attributionFor", () => {
  it.each([
    ["keyless", [], [FOOTER]],
    ["keyless", ["coingecko"], [CG, FOOTER]],
    ["keyless", ["geckoterminal"], [GT_TRADE, GT_REPORT, FOOTER]],
    ["demo", ["coingecko", "geckoterminal"], [CG, GT_TRADE, GT_REPORT, FOOTER]],
    ["demo", ["solana-rpc", "jupiter"], [FOOTER]],
    ["analyst", ["coingecko"], [PAID("trade"), FOOTER]],
    ["analyst", ["coingecko", "geckoterminal"], [PAID("trade"), PAID("report"), FOOTER]],
  ] as const)("%s with %j", (plan, sources, expected) => {
    expect(attributionFor(plan as PlanId, sources as readonly SourceId[])).toEqual(expected);
  });

  it("never implies endorsement", () => {
    const lines = [
      ...Object.values(WORDING),
      ...(["keyless", "demo", "analyst"] as const).flatMap((p) =>
        attributionFor(p, ["coingecko", "geckoterminal"]).map((a) => a.text),
      ),
    ];
    for (const line of lines) expect(line).not.toMatch(/partner|official|endorse/i);
  });
});

describe("drawerAttribution", () => {
  it("links the pool's GeckoTerminal page", () => {
    const pool = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
    expect(drawerAttribution(pool)).toEqual({
      text: "Source: GeckoTerminal",
      href: `https://www.geckoterminal.com/solana/pools/${pool}`,
      where: "drawer",
    });
    expect(() => drawerAttribution("../x?y")).toThrow(RangeError);
  });
});
