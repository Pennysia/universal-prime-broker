import { formatBps } from "@upb/core/format";
import { needsRiskTick } from "@upb/core/market";
import type { Offer } from "@upb/core/model/offer";
import { riskAccepted, type RiskTick as Tick, tickFor } from "../../lib/trade/cta";
import styles from "./RiskTick.module.css";

/** What the tick accepts: the offer's cost against the market, or an unknown one. */
export function riskLabel(offer: Offer): string {
  const cost = offer.vsMarket.costCentiBps;
  return offer.vsMarket.gateKnown && cost !== null
    ? `Accept ${formatBps(cost)} below market`
    : "Accept unknown market price";
}

export interface RiskTickProps {
  offer: Offer;
  /** The quote key the offer answers: a tick holds for this key only. */
  quoteKey: string;
  tick: Tick | null;
  disabled?: boolean;
  onChange: (tick: Tick | null) => void;
}

/** Shown when the offer is 5 % or more below the market, or the market price is unknown. */
export function RiskTick({ offer, quoteKey, tick, disabled = false, onChange }: RiskTickProps) {
  if (!needsRiskTick(offer.vsMarket)) return null;
  const checked = riskAccepted(tick, offer, quoteKey);
  return (
    <label className={styles["tick"]}>
      <input
        className={styles["box"]}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked ? tickFor(offer, quoteKey) : null)}
      />
      {riskLabel(offer)}
    </label>
  );
}
