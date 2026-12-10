import type { PlanId } from "@upb/core/model/report";
import { type Precision, planBadgeText } from "../../lib/report/plan";
import { Badge } from "../ui/Badge";

export interface PlanBadgeProps {
  plan: PlanId;
  precision: Precision | null;
}

/** "Analyst · 1-second candles", "Keyless · minute candles". */
export function PlanBadge({ plan, precision }: PlanBadgeProps) {
  const text = planBadgeText(plan, precision);
  return (
    <Badge tone={text.downgraded ? "warn" : "accent"} title={text.title}>
      {text.label}
    </Badge>
  );
}
