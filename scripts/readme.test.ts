import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLAN_PROFILES } from "../packages/coingecko/src/plan";
import { INDEX_LAG_MS, MAX_AGE_MS } from "../packages/core/src/model/observed";
import {
  BAND_FLOOR_CENTI_BPS,
  DUST_USD,
  IMPLAUSIBLE_BAND_FACTOR,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_REFERENCE_RESERVE_USD,
} from "../packages/core/src/report-math";
import { REPO_ROOT } from "./repo";

const README = readFileSync(`${REPO_ROOT}README.md`, "utf8");

/** The README's `## <title>` section, up to the next one. */
function section(title: string): string {
  const start = README.indexOf(`\n## ${title}\n`);
  if (start < 0) throw new Error(`README has no "## ${title}" section`);
  const end = README.indexOf("\n## ", start + 1);
  return README.slice(start, end < 0 ? undefined : end);
}

/** First column → second column of every body row of the section's table. */
function valuesOf(text: string): Map<string, string> {
  const rows = text
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("|---"))
    .slice(1)
    .map((line) => line.split("|").map((cell) => cell.trim()));
  return new Map(rows.map((cells) => [cells[1] ?? "", cells[2] ?? ""]));
}

const CENTI_BPS_PER_BPS = 100n;
const CENTI_BPS_PER_PERCENT = 10_000n;
const USD = 10n ** 18n;

function whole(value: bigint, unit: bigint): bigint {
  expect(value % unit).toBe(0n);
  return value / unit;
}
const bps = (centi: bigint) => `${whole(centi, CENTI_BPS_PER_BPS)} bps`;
const percent = (centi: bigint) => `${whole(centi, CENTI_BPS_PER_PERCENT)}%`;
const usd = (e18: bigint) =>
  `$${whole(e18, USD)
    .toString()
    .replace(/\B(?=(\d{3})+$)/g, ",")}`;
const seconds = (ms: number) => {
  expect(ms % 1000).toBe(0);
  return `${ms / 1000} s`;
};
const methods = (list: readonly string[]) => list.map((m) => `\`${m}\``).join(" → ");

describe("README Assumptions table", () => {
  const values = valuesOf(section("Assumptions"));

  it("keyless and Demo share one method order", () => {
    expect(PLAN_PROFILES.demo.reportMethods).toEqual(PLAN_PROFILES.keyless.reportMethods);
  });

  it.each<[string, string]>([
    ["Reference method order, Keyless and Demo", methods(PLAN_PROFILES.keyless.reportMethods)],
    ["Reference method order, Analyst", methods(PLAN_PROFILES.analyst.reportMethods)],
    ["Band floor, candles", bps(BAND_FLOOR_CENTI_BPS.candles)],
    ["Band floor, prior trade", bps(BAND_FLOOR_CENTI_BPS.prior_trade)],
    ["Index lag (a candle counts once final)", seconds(INDEX_LAG_MS)],
    ["Maximum reference age, 1-second candles", seconds(MAX_AGE_MS.report1s)],
    ["Maximum reference age, minute candles", seconds(MAX_AGE_MS.report1m)],
    ["Maximum reference age, prior trade", seconds(MAX_AGE_MS.reportTrade)],
    ["Guard 1: minimum pool reserve (unknown fails)", usd(MIN_REFERENCE_RESERVE_USD)],
    ["Guard 2: band cap", percent(MAX_BAND_CENTI_BPS)],
    ["Guard 3: dust (sell side at the reference)", usd(DUST_USD)],
    [
      "Guard 4: implausible gap to the market",
      `max(${IMPLAUSIBLE_BAND_FACTOR} × band, ${percent(IMPLAUSIBLE_FLOOR_CENTI_BPS)})`,
    ],
  ])("%s matches the code", (assumption, value) => {
    expect(values.get(assumption)).toBe(value);
  });

  it("lists nothing the code does not define", () => {
    expect(values.size).toBe(12);
  });
});
