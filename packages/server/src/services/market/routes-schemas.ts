/** Query parameter schemas and mint param validation for market intelligence routes. */
import { isAddress, type Mint, mint as toMint } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Schema } from "../../http/types";
import { type ChartScope, parseChartScope } from "./chart";
import { parseTradesScope, type TradesScope } from "./pools";
import { type ChartMetric, type ChartRange, isChartRange } from "./types";

export interface ChartQuery {
  range: ChartRange;
  metric: ChartMetric;
  scope: ChartScope;
}

export interface TradesQuery {
  scope: TradesScope;
}

export const chartQuerySchema: Schema<ChartQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const record = input as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "range" && key !== "metric" && key !== "scope") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const rawRange = record["range"];
    const range: ChartRange = rawRange === undefined ? "1D" : (rawRange as ChartRange);
    if (rawRange !== undefined && !isChartRange(rawRange)) {
      return { ok: false, issues: ["range must be one of 1H, 1D, 1W, 1M, 1Y, ALL"] };
    }
    const rawMetric = record["metric"];
    if (rawMetric !== undefined && rawMetric !== "price" && rawMetric !== "mcap") {
      return { ok: false, issues: ["metric must be price or mcap"] };
    }
    const metric: ChartMetric = rawMetric === "mcap" ? "mcap" : "price";
    const scope = parseChartScope(record["scope"]);
    if (scope === null) {
      return { ok: false, issues: ["scope must be pool or all-pools"] };
    }
    return { ok: true, value: { range, metric, scope } };
  },
};

export const tradesQuerySchema: Schema<TradesQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const record = input as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "scope") {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const scope = parseTradesScope(record["scope"]);
    if (scope === null) {
      return { ok: false, issues: ["scope must be pool or all-pools"] };
    }
    return { ok: true, value: { scope } };
  },
};

export function requireMintParam(params: Readonly<Record<string, string>>): Mint {
  const rawMint = params["mint"];
  if (rawMint === undefined || !isAddress(rawMint)) {
    throw new ApiError("bad_request", "invalid token mint address", { reason: "mint" });
  }
  return toMint(rawMint);
}
