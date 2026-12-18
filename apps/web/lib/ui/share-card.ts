"use client";

/**
 * Pure client-side HTML5 Canvas PNG renderer for shareable Pennysia cards:
 * - Fill-Quality Execution Audit card (`/report`)
 * - Live Perpetual Position PnL card (`/profile`)
 * Zero external dependencies, zero inline HTML styles, 100% CSP-compliant.
 */

import { formatBps, formatUsd } from "@upb/core/format";
import type { UsdE18 } from "@upb/core/model/amount";
import type { ReportView } from "@upb/core/model/report";
import {
  formatSignedUsdDecimal,
  formatUsdDecimal,
  PERPS_ACCOUNT_VENUE_LABELS,
  type PerpsAccountPositionWire,
  parseSignedUsdE18,
} from "../../components/account/perps-account-api";
import { computeExecutionVerdict } from "../report/report-analytics";
import { shortAddress } from "./links";

export type ShareCardTone = "positive" | "negative" | "warn" | "neutral";

export interface ShareCardStat {
  readonly label: string;
  readonly value: string;
}

export interface ShareCardSpec {
  readonly badge: string;
  readonly title: string;
  readonly subtitle: string;
  readonly heroLabel: string;
  readonly heroValue: string;
  readonly tone: ShareCardTone;
  readonly stats: readonly ShareCardStat[];
  readonly footerLeft: string;
  readonly footerRight: string;
}

const ACCENT: Readonly<Record<ShareCardTone, string>> = {
  positive: "#10b981",
  negative: "#ef4444",
  warn: "#f59e0b",
  neutral: "#e5e7eb",
};

function signedUsdText(val: UsdE18 | null): string {
  if (val === null) return "—";
  if (val > 0n) return `-${formatUsd(val)}`;
  if (val < 0n) return `+${formatUsd(-val as UsdE18)}`;
  return "$0.00";
}

/** Builds a deterministic share-card spec from a `/report` Fill-Quality Audit. */
export function buildAuditCardSpec(view: ReportView): ShareCardSpec {
  const walletLabel = shortAddress(view.wallet);
  const verdict = view.summary !== null ? computeExecutionVerdict(view.summary, view.rows) : null;
  const netUsd = view.summary?.net?.value ?? null;
  const feesUsd = view.summary?.fees?.value ?? null;
  const medianCentiBps = view.summary?.medianCentiBps ?? null;
  const scored = view.summary?.priced ?? 0;

  return {
    badge: verdict?.grade ? `GRADE ${verdict.grade}` : "FILL AUDIT",
    title: "Solana Execution Quality Audit",
    subtitle: `${walletLabel} · Verified against closed CoinGecko / GeckoTerminal candles`,
    heroLabel: verdict?.headline ?? "Execution audit summary",
    heroValue:
      netUsd !== null
        ? signedUsdText(netUsd)
        : medianCentiBps !== null
          ? formatBps(medianCentiBps)
          : `${scored} fills`,
    tone: verdict?.tone ?? "neutral",
    stats: [
      { label: "Scored Swaps", value: String(scored) },
      { label: "Total Fees", value: feesUsd !== null ? formatUsd(feesUsd) : "—" },
      {
        label: "Pennysia Median",
        value: verdict?.upbMedianCentiBps != null ? formatBps(verdict.upbMedianCentiBps) : "—",
      },
      {
        label: "External Median",
        value:
          verdict?.externalMedianCentiBps != null ? formatBps(verdict.externalMedianCentiBps) : "—",
      },
    ],
    footerLeft: "Pennysia · Universal Prime Broker on Solana",
    footerRight: "upb.pennysia.com/report",
  };
}

/** Computes exact BigInt-scaled ROE % string from unrealized PnL & collateral, or null. */
export function computePerpRoePct(
  pnlUsd: string | null,
  collateralUsd: string | null,
): string | null {
  const pnl = parseSignedUsdE18(pnlUsd);
  const col = parseSignedUsdE18(collateralUsd);
  if (pnl === null || col === null || col <= 0n) return null;
  const roeBps = (pnl * 10_000n) / col;
  const sign = roeBps > 0n ? "+" : roeBps < 0n ? "-" : "";
  const abs = roeBps < 0n ? -roeBps : roeBps;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${sign}${whole.toString()}.${frac}% ROE`;
}

/** Builds a deterministic share-card spec from an active perpetual position in `/profile`. */
export function buildPerpPnlCardSpec(pos: PerpsAccountPositionWire): ShareCardSpec {
  const venueName = PERPS_ACCOUNT_VENUE_LABELS[pos.venue];
  const pnlVal = parseSignedUsdE18(pos.unrealizedPnlUsd);
  const tone: ShareCardTone =
    pnlVal === null || pnlVal === 0n ? "neutral" : pnlVal > 0n ? "positive" : "negative";
  const roe = computePerpRoePct(pos.unrealizedPnlUsd, pos.collateralUsd);
  const sideTag = pos.side === "long" ? "LONG" : "SHORT";

  return {
    badge: `${sideTag} · ${venueName.toUpperCase()}`,
    title: `${pos.symbol}-PERP`,
    subtitle: `${pos.isolated ? "Isolated" : "Cross"} Margin · Non-Custodial Solana Perps`,
    heroLabel: roe ?? "Unrealized PnL",
    heroValue: formatSignedUsdDecimal(pos.unrealizedPnlUsd),
    tone,
    stats: [
      { label: "Entry Price", value: formatUsdDecimal(pos.entryPriceUsd) },
      { label: "Mark Price", value: formatUsdDecimal(pos.markPriceUsd) },
      { label: "Collateral", value: formatUsdDecimal(pos.collateralUsd) },
      { label: "Liq. Price", value: formatUsdDecimal(pos.liquidationPriceUsd) },
    ],
    footerLeft: "Pennysia · Universal Prime Broker on Solana",
    footerRight: `upb.pennysia.com/t/${pos.symbol}`,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Renders a ShareCardSpec to a 1200x630 PNG Blob via offscreen HTML5 Canvas. */
export async function renderShareCardBlob(spec: ShareCardSpec): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const W = 1200;
  const H = 630;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return null;

  const accent = ACCENT[spec.tone];
  ctx.fillStyle = "#0f0f0f";
  ctx.fillRect(0, 0, W, H);

  // Subtle top glow
  const grad = ctx.createRadialGradient(260, 120, 20, 260, 120, 520);
  grad.addColorStop(0, `${accent}24`);
  grad.addColorStop(1, "#0f0f0f00");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Outer panel
  drawRoundedRect(ctx, 40, 40, W - 80, H - 80, 28);
  ctx.fillStyle = "#161616";
  ctx.fill();
  ctx.strokeStyle = "#2b2b2b";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Header brand + badge
  ctx.fillStyle = "#ffffff";
  ctx.font = "700 28px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText("Pennysia", 84, 108);

  ctx.font = "700 18px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  const badgeW = Math.max(120, ctx.measureText(spec.badge).width + 36);
  drawRoundedRect(ctx, W - 84 - badgeW, 78, badgeW, 40, 20);
  ctx.fillStyle = `${accent}22`;
  ctx.fill();
  ctx.strokeStyle = `${accent}66`;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillText(spec.badge, W - 84 - badgeW + 18, 104);

  // Title & subtitle
  ctx.fillStyle = "#f9fafb";
  ctx.font = "700 42px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText(spec.title, 84, 186);

  ctx.fillStyle = "#9ca3af";
  ctx.font = "500 20px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText(spec.subtitle.slice(0, 74), 84, 222);

  // Hero metric
  ctx.fillStyle = accent;
  ctx.font = "800 76px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText(spec.heroValue, 84, 326);

  ctx.fillStyle = "#d1d5db";
  ctx.font = "600 22px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText(spec.heroLabel.slice(0, 68), 84, 366);

  // Stat cards row
  const gap = 18;
  const count = Math.min(4, spec.stats.length);
  const cardW = (W - 168 - gap * (count - 1)) / Math.max(1, count);
  for (let i = 0; i < count; i += 1) {
    const st = spec.stats[i];
    if (st === undefined) continue;
    const x = 84 + i * (cardW + gap);
    drawRoundedRect(ctx, x, 404, cardW, 104, 16);
    ctx.fillStyle = "#1f1f1f";
    ctx.fill();
    ctx.strokeStyle = "#2e2e2e";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#9ca3af";
    ctx.font = "600 16px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
    ctx.fillText(st.label, x + 20, 440);

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 26px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
    ctx.fillText(st.value.slice(0, 16), x + 20, 484);
  }

  // Footer
  ctx.fillStyle = "#6b7280";
  ctx.font = "500 18px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText(spec.footerLeft, 84, 558);
  const rightW = ctx.measureText(spec.footerRight).width;
  ctx.fillStyle = "#d1d5db";
  ctx.fillText(spec.footerRight, W - 84 - rightW, 558);

  return new Promise<Blob | null>((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

/** Downloads a PNG share card and attempts clipboard copy when supported. */
export async function downloadShareCardPng(
  spec: ShareCardSpec,
  filename: string,
): Promise<boolean> {
  const blob = await renderShareCardBlob(spec);
  if (blob === null || typeof document === "undefined") return false;
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof ClipboardItem !== "undefined"
    ) {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    }
  } catch {
    // Clipboard image write is optional (falls through cleanly to file download).
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return true;
}
