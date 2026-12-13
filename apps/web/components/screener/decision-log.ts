/**
 * Pure Stage 4 Decision Log helpers for `/screener`:
 * - Re-evaluates pools with Pennysia Screener Model when on-chain token intel loads
 * - Builds auditable in-memory decision log entries (never persisted to disk/localStorage)
 * - Filters by verdict, computes summary counts, and builds JSON/CSV exports
 */
import {
  type AssetProfile,
  classifyAssetProfile,
  evaluateScreenerPool,
  isRegulatedIssuerAsset,
  PENNYSIA_MODEL_LABEL,
  type ScreenerEvaluation,
  type ScreenerVerdict,
} from "@upb/core/screener-score";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import type { ScreenedPoolWire, ScreenerPresetId } from "./screener-types";

export type DecisionLogStage = "screen" | "risk_check";
export type VerdictFilter = "all" | ScreenerVerdict;

export interface DecisionLogEntry {
  readonly id: string;
  readonly timestampMs: number;
  readonly stage: DecisionLogStage;
  readonly preset: ScreenerPresetId;
  readonly poolAddress: string;
  readonly poolName: string;
  readonly dex: string | null;
  readonly baseTokenMint: string | null;
  readonly reviewedSymbol: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly evaluation: ScreenerEvaluation;
}

const REVIEWED_BY_MINT = new Map<string, (typeof REVIEWED_TOKENS)[number]>(
  REVIEWED_TOKENS.map((t) => [t.mint, t]),
);

/** Resolves the asset profile for a screened pool from server data or reviewed catalog. */
export function resolvePoolProfile(pool: ScreenedPoolWire): AssetProfile {
  if (pool.assetProfile !== undefined) return pool.assetProfile;
  const reviewed =
    pool.baseTokenMint !== null ? (REVIEWED_BY_MINT.get(pool.baseTokenMint) ?? null) : null;
  if (reviewed !== null) return classifyAssetProfile(reviewed);
  return pool.reviewedSymbol !== null ? "reviewed" : "long_tail";
}

/** Evaluates a pool with optional on-chain token intel using the deterministic Pennysia model. */
export function evaluatePoolWithIntel(
  pool: ScreenedPoolWire,
  intel: TokenIntelPayload | null,
): ScreenerEvaluation {
  if (intel === null && pool.evaluation !== undefined) return pool.evaluation;
  const reviewed =
    pool.baseTokenMint !== null ? (REVIEWED_BY_MINT.get(pool.baseTokenMint) ?? null) : null;
  const assetProfile = intel?.assetProfile ?? resolvePoolProfile(pool);
  return evaluateScreenerPool({
    assetProfile,
    regulatedIssuer: isRegulatedIssuerAsset(reviewed),
    reserveUsd: pool.reserveUsd,
    volume24hUsd: pool.volume24hUsd,
    turnoverRatio: pool.turnoverRatio,
    buyPressurePct: pool.buyPressurePct,
    buys24h: pool.buys24h,
    sells24h: pool.sells24h,
    buyers24h: pool.buyers24h,
    change1hPct: pool.change1hPct,
    change24hPct: pool.change24hPct,
    ageHours: pool.ageHours,
    intel:
      intel !== null && intel.reason === null
        ? {
            gtScore: intel.info?.gtScore ?? null,
            isHoneypot: intel.info?.isHoneypot ?? null,
            mintAuthority: intel.info?.mintAuthority ?? null,
            freezeAuthority: intel.info?.freezeAuthority ?? null,
            top10Pct: intel.top10Pct,
          }
        : null,
  });
}

/** Builds Stage 4 Decision Log entries from a completed pool screen. */
export function buildScreenLogEntries(
  pools: readonly ScreenedPoolWire[],
  preset: ScreenerPresetId,
  observedAtMs: number,
): readonly DecisionLogEntry[] {
  return pools.map((pool) => ({
    id: `screen:${pool.poolAddress}:${observedAtMs}`,
    timestampMs: observedAtMs,
    stage: "screen",
    preset,
    poolAddress: pool.poolAddress,
    poolName: pool.name,
    dex: pool.dex,
    baseTokenMint: pool.baseTokenMint,
    reviewedSymbol: pool.reviewedSymbol,
    priceUsd: pool.priceUsd,
    change24hPct: pool.change24hPct,
    evaluation: evaluatePoolWithIntel(pool, null),
  }));
}

let nextRiskLogSeq = 0;

/** Builds an upgraded Decision Log entry after Stage 2 on-chain risk inspection completes. */
export function buildRiskCheckLogEntry(
  pool: ScreenedPoolWire,
  preset: ScreenerPresetId,
  evaluation: ScreenerEvaluation,
  checkedAtMs: number,
): DecisionLogEntry {
  nextRiskLogSeq += 1;
  return {
    id: `risk:${pool.poolAddress}:${checkedAtMs}:${nextRiskLogSeq}`,
    timestampMs: checkedAtMs,
    stage: "risk_check",
    preset,
    poolAddress: pool.poolAddress,
    poolName: pool.name,
    dex: pool.dex,
    baseTokenMint: pool.baseTokenMint,
    reviewedSymbol: pool.reviewedSymbol,
    priceUsd: pool.priceUsd,
    change24hPct: pool.change24hPct,
    evaluation,
  };
}

export function buildObservedByMint(
  pools: readonly ScreenedPoolWire[],
): ReadonlyMap<string, { readonly priceUsd: number | null; readonly change24hPct: number | null }> {
  const best = new Map<
    string,
    { rev: number; priceUsd: number | null; change24hPct: number | null }
  >();
  for (const p of pools) {
    if (p.baseTokenMint === null) continue;
    const rev = p.reserveUsd !== null && Number.isFinite(p.reserveUsd) ? p.reserveUsd : -1;
    const prev = best.get(p.baseTokenMint);
    if (prev === undefined || rev > prev.rev) {
      best.set(p.baseTokenMint, { rev, priceUsd: p.priceUsd, change24hPct: p.change24hPct });
    }
  }
  return best;
}

/** Filters Decision Log entries by verdict (`all` / `actionable` / `watch` / `avoid`). */
export function filterDecisionLog(
  entries: readonly DecisionLogEntry[],
  verdict: VerdictFilter,
): readonly DecisionLogEntry[] {
  if (verdict === "all") return entries;
  return entries.filter((e) => e.evaluation.verdict === verdict);
}

export interface VerdictCounts {
  readonly all: number;
  readonly actionable: number;
  readonly watch: number;
  readonly avoid: number;
  readonly hardGateFails: number;
}

export function countDecisionVerdicts(
  entries: readonly { readonly evaluation: ScreenerEvaluation }[],
): VerdictCounts {
  let actionable = 0;
  let watch = 0;
  let avoid = 0;
  let hardGateFails = 0;
  for (const e of entries) {
    if (e.evaluation.verdict === "actionable") actionable += 1;
    else if (e.evaluation.verdict === "watch") watch += 1;
    else avoid += 1;
    if (e.evaluation.hardGateFailed) hardGateFails += 1;
  }
  return { all: entries.length, actionable, watch, avoid, hardGateFails };
}

export function verdictLabel(v: ScreenerVerdict): string {
  if (v === "actionable") return "Actionable";
  if (v === "watch") return "Watch";
  return "Avoid";
}

export function profileLabel(p: AssetProfile): string {
  if (p === "tokenized_stock") return "Stock";
  if (p === "reviewed") return "Reviewed";
  return "Long-tail";
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Builds RFC-4180 CSV export for the active Decision Log view (formula-injection safe). */
export function buildDecisionLogCsv(entries: readonly DecisionLogEntry[]): string {
  const header = [
    "Timestamp (UTC)",
    "Stage",
    "Pool",
    "DEX",
    "Symbol",
    "Base Mint",
    "Asset Profile",
    "Model",
    "Verdict",
    "Score (0-100)",
    "Hard Gate Failed",
    "Fired Rules",
    "Reasons",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const e of entries) {
    const ev = e.evaluation;
    const failedReasons = ev.gates
      .filter((g) => !g.passed)
      .map((g) => g.reason)
      .join("; ");
    const reasons = failedReasons.length > 0 ? failedReasons : ev.summary;
    const row = [
      new Date(e.timestampMs).toISOString(),
      e.stage === "risk_check" ? "Risk Check" : "Screen",
      e.poolName,
      e.dex ?? "",
      e.reviewedSymbol ?? "",
      e.baseTokenMint ?? "",
      profileLabel(ev.assetProfile),
      `${PENNYSIA_MODEL_LABEL} (not a CoinGecko API field)`,
      verdictLabel(ev.verdict),
      String(ev.score),
      ev.hardGateFailed ? "yes" : "no",
      ev.firedRules.join(" | "),
      reasons,
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

/** Builds structured JSON export for the active Decision Log view. */
export function buildDecisionLogJson(entries: readonly DecisionLogEntry[]): string {
  return JSON.stringify(
    {
      model: PENNYSIA_MODEL_LABEL,
      disclosure:
        "Composite score (0-100) and hard-gate verdicts are computed by Pennysia from observed CoinGecko metrics and are not CoinGecko API fields.",
      dataProvider: "CoinGecko API",
      exportedAt: new Date().toISOString(),
      count: entries.length,
      entries: entries.map((e) => ({
        timestamp: new Date(e.timestampMs).toISOString(),
        stage: e.stage,
        preset: e.preset,
        poolAddress: e.poolAddress,
        poolName: e.poolName,
        dex: e.dex,
        baseTokenMint: e.baseTokenMint,
        reviewedSymbol: e.reviewedSymbol,
        assetProfile: e.evaluation.assetProfile,
        verdict: e.evaluation.verdict,
        score: e.evaluation.score,
        hardGateFailed: e.evaluation.hardGateFailed,
        breakdown: e.evaluation.breakdown,
        firedRules: e.evaluation.firedRules,
        gates: e.evaluation.gates,
        summary: e.evaluation.summary,
      })),
    },
    null,
    2,
  );
}

/** Triggers a browser download for a generated CSV or JSON decision log artifact. */
export function downloadDecisionLogFile(
  content: string,
  mimeType: string,
  ext: "csv" | "json",
): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `pennysia-decision-log-${stamp}.${ext}`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
