/**
 * RFC-4180 CSV export, plain-text audit summary, and local recent-audits persistence for `/report`.
 */

import { toDecimalString } from "@upb/core/decimal";
import { formatAmount, formatBps, formatUsd } from "@upb/core/format";
import type { ReportView } from "@upb/core/model/report";
import { shortAddress, txUrl } from "../ui/links";
import { classLabel, legLabel, unpricedLabel } from "./reasons";
import { computeExecutionVerdict, groupFillsByVenue } from "./report-analytics";

export interface RecentReportEntry {
  readonly reportId: string;
  readonly wallet: string;
  readonly savedAt: number;
}

const RECENT_KEY = "upb:recent-reports:v1";
const MAX_RECENT = 5;

function formatSignedCentiBpsCsv(val: bigint | null | undefined): string {
  if (val === null || val === undefined) return "";
  return val < 0n ? `-${toDecimalString(-val, 2)}` : toDecimalString(val, 2);
}

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

/** Builds a clean RFC-4180 CSV export of every audited fill row. */
export function buildReportCsv(view: ReportView): string {
  const header = [
    "timestamp_utc",
    "signature",
    "via",
    "venue",
    "sell_token",
    "sell_amount",
    "buy_token",
    "landed_amount",
    "vs_market_bps",
    "band_bps",
    "cost_usd",
    "fees_usd",
    "status",
    "flags",
    "explorer_url",
  ];
  const lines = [header.join(",")];
  for (const r of view.rows) {
    const status =
      r.unpricedReason !== null
        ? unpricedLabel(r.unpricedReason)
        : r.cost.class !== null
          ? classLabel(r.cost.class)
          : "Unbanded";
    const cols = [
      new Date(r.blockTime).toISOString(),
      r.signature,
      r.via,
      r.venue.label,
      legLabel(r.sell),
      formatAmount(r.sell.raw, r.sell.decimals),
      legLabel(r.buy),
      formatAmount(r.stages.landed, r.buy.decimals),
      formatSignedCentiBpsCsv(r.cost.vsMarketCentiBps),
      formatSignedCentiBpsCsv(r.reference?.bandCentiBps),
      r.cost.costUsd !== null ? formatUsd(r.cost.costUsd) : "",
      r.cost.feesUsd !== null ? formatUsd(r.cost.feesUsd) : "",
      status,
      r.flags.join("|"),
      txUrl(r.signature) ?? "",
    ];
    lines.push(cols.map(csvCell).join(","));
  }
  return lines.join("\n");
}

/** Builds a concise shareable plain-text execution report card. */
export function buildShareSummary(view: ReportView): string {
  const walletLabel = shortAddress(view.wallet);
  if (view.summary === null) return `Pennysia Fill-Quality Audit · ${walletLabel}`;
  const verdict = computeExecutionVerdict(view.summary, view.rows);
  const gradeTag = verdict.grade !== null ? `Grade ${verdict.grade} · ` : "";
  const lines = [
    `Pennysia Fill-Quality Audit (${walletLabel})`,
    `${gradeTag}${verdict.headline}`,
    verdict.detail,
  ];
  const venues = groupFillsByVenue(view.rows).slice(0, 3);
  if (venues.length > 0) {
    lines.push(
      `Venues: ${venues.map((v) => `${v.venue} (${v.swaps} swaps${v.medianCentiBps !== null ? `, ${formatBps(v.medianCentiBps)}` : ""})`).join(" · ")}`,
    );
  }
  return lines.join("\n");
}

export function loadRecentReports(): readonly RecentReportEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentReportEntry =>
          typeof x === "object" &&
          x !== null &&
          typeof (x as RecentReportEntry).reportId === "string" &&
          typeof (x as RecentReportEntry).wallet === "string" &&
          typeof (x as RecentReportEntry).savedAt === "number",
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function saveRecentReport(entry: RecentReportEntry): void {
  if (typeof window === "undefined") return;
  try {
    const prev = loadRecentReports().filter(
      (r) => r.reportId !== entry.reportId && r.wallet !== entry.wallet,
    );
    window.localStorage.setItem(RECENT_KEY, JSON.stringify([entry, ...prev].slice(0, MAX_RECENT)));
  } catch {
    // Ignore private-mode storage failures.
  }
}
