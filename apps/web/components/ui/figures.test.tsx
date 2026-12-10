import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  type CentiBps,
  type Mint,
  U64_MAX,
  type UnixMs,
  type UsdE18,
} from "@upb/core/model/amount";
import type { ReferenceEvidence } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { markup, structure } from "../../lib/ui/testing";
import { Age } from "./Age";
import { Amount } from "./Amount";
import { Bps } from "./Bps";
import { SourceNote } from "./SourceNote";
import { Usd } from "./Usd";

const usd = (v: bigint) => v as UsdE18;
const cbps = (v: bigint) => v as CentiBps;

describe("unknown values", () => {
  it.each([
    ["Amount", <Amount key="a" raw={null} decimals={6} why="Not landed" />, "Not landed"],
    [
      "Amount, no decimals",
      <Amount key="b" raw={5n} decimals={null} why="No decimals" />,
      "No decimals",
    ],
    ["Usd", <Usd key="c" value={null} why="No priced swaps" />, "No priced swaps"],
    ["Bps", <Bps key="d" value={null} why="No reference" />, "No reference"],
    ["Age", <Age key="e" ms={null} why="Source gives no time" />, "Source gives no time"],
  ])("%s prints an em dash with the reason as its title", (_name, node, why) => {
    expect(structure(node)).toBe(`<span title="${why}">—</span>`);
  });
});

describe("known values", () => {
  it("Amount formats a bigint exactly, even past 2^53", () => {
    expect(structure(<Amount raw={U64_MAX} decimals={0} symbol="X" why="" />)).toBe(
      '<data value="18446744073709551615">18,446,744,073,709,551,615<span>X</span></data>',
    );
    expect(structure(<Amount raw={149_870_000n} decimals={6} why="" />)).toBe(
      '<data value="149870000">149.87</data>',
    );
  });

  it("Amount shows every digit when exact", () => {
    expect(structure(<Amount raw={149_130_600n} decimals={6} why="" />)).toContain(">149.13<");
    expect(structure(<Amount raw={149_130_600n} decimals={6} why="" exact />)).toContain(
      ">149.1306<",
    );
    expect(structure(<Amount raw={U64_MAX} decimals={18} why="" exact />)).toContain(
      ">18.446744073709551615<",
    );
  });

  it("Usd shows the sign, or the magnitude when asked", () => {
    expect(structure(<Usd value={usd(-3_100_000_000_000_000_000n)} why="" />)).toContain(
      ">−$3.10<",
    );
    expect(structure(<Usd value={usd(-3_100_000_000_000_000_000n)} abs why="" />)).toBe(
      '<data value="3100000000000000000">$3.10</data>',
    );
  });

  it("Bps prints bps or percent, and a band with ±", () => {
    expect(structure(<Bps value={cbps(867n)} why="" />)).toContain(">8.7 bps<");
    expect(structure(<Bps value={cbps(1500n)} band why="" />)).toContain(">± 15.0 bps<");
    expect(structure(<Bps value={cbps(41_000n)} why="" />)).toContain(">4.10 %<");
  });

  it("Age prints an upper bound", () => {
    expect(structure(<Age ms={63_200} bound="upper" why="" />)).toBe("<span>≤ 64 s</span>");
  });

  it("a known value carries its hover note", () => {
    expect(markup(<Usd value={usd(0n)} why="" title="GeckoTerminal" />)).toContain(
      'title="GeckoTerminal"',
    );
  });
});

describe("SourceNote", () => {
  const evidence: ReferenceEvidence = {
    method: "pair_1m",
    pools: ["8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj"],
    tokenParam: ["So11111111111111111111111111111111111111112" as Mint],
    timeframe: "minute",
    lastCandleStart: Date.UTC(2026, 11, 10, 12, 3, 0) as UnixMs,
    window: { from: 0 as UnixMs, to: 1 as UnixMs },
    distinctPrices: 6,
    steppedBackFrom: null,
  };

  it("renders the source and the evidence, with the whole note as its title", () => {
    const html = structure(
      <SourceNote
        source={{ id: "geckoterminal", endpoint: "GT pool OHLCV minute" }}
        evidence={evidence}
      />,
    );
    expect(html).toBe(
      '<div title="GeckoTerminal · GT pool OHLCV minute · Pair candle, 1 m · start 12:03:00 UTC · 1 pool · 6 distinct prices"><ul><li>GeckoTerminal · GT pool OHLCV minute</li><li>Pair candle, 1 m</li><li>start 12:03:00 UTC</li><li>1 pool</li><li>6 distinct prices</li></ul></div>',
    );
  });

  it("renders only the source when there is no evidence", () => {
    expect(
      structure(<SourceNote source={{ id: "coingecko", endpoint: "CG simple token price" }} />),
    ).toBe(
      '<div title="CoinGecko · CG simple token price"><ul><li>CoinGecko · CG simple token price</li></ul></div>',
    );
  });
});

describe("bigint stays bigint", () => {
  const WEB = join(import.meta.dirname, "../..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (name === "node_modules" || name === ".next") return [];
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return files(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });

  it("no web source converts a number with Number(), parseFloat or parseInt", () => {
    const hits = files(WEB).flatMap((file) =>
      /\bNumber\(|\bparseFloat\(|\bparseInt\(/.test(readFileSync(file, "utf8"))
        ? [relative(WEB, file)]
        : [],
    );
    expect(hits).toEqual([]);
  });
});
