/** The plan badge's text: which CoinGecko plan priced the report, and at what precision. */
import type { PlanView } from "@upb/core/contract/meta";
import type { PlanId, ReportView } from "@upb/core/model/report";

export type Precision = "second" | "minute";

export function planName(plan: PlanId): string {
  switch (plan) {
    case "keyless":
      return "Keyless";
    case "demo":
      return "Demo";
    case "analyst":
      return "Analyst";
  }
}

export function precisionLabel(precision: Precision): string {
  return precision === "second" ? "1-second candles" : "minute candles";
}

/**
 * The precision the report actually used: from the candle methods of its priced rows when there
 * are any (`prior_trade` uses no candle, so it says nothing about precision), else what meta
 * says the same plan uses, else unknown (null).
 */
export function reportPrecision(view: ReportView, meta: PlanView | null): Precision | null {
  const methods = view.summary?.methods ?? {};
  const used = (Object.keys(methods) as (keyof typeof methods)[]).filter(
    (m) => (methods[m] ?? 0) > 0,
  );
  if (used.some((m) => m.endsWith("_1s"))) return "second";
  if (used.some((m) => m.endsWith("_1m"))) return "minute";
  if (meta !== null && meta.plan === view.plan) return meta.precision;
  return null;
}

export interface PlanBadgeText {
  label: string;
  /** Hover: what the precision means, or why it is lower than the plan allows. */
  title: string;
  downgraded: boolean;
}

export function planBadgeText(plan: PlanId, precision: Precision | null): PlanBadgeText {
  const name = planName(plan);
  if (precision === null) {
    return { label: name, title: "Candle precision not known yet", downgraded: false };
  }
  const downgraded = plan === "analyst" && precision === "minute";
  return {
    label: `${name} · ${precisionLabel(precision)}`,
    title: downgraded
      ? "Second candles unavailable for this report; minute candles used"
      : `References from GeckoTerminal ${precisionLabel(precision)}`,
    downgraded,
  };
}
