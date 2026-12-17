"use client";

import type { ExecutionMode } from "@upb/core/contract/order";
import type { PerpsCexEdge } from "../markets/types";
import styles from "./BuyBox.module.css";
import { ExecutionLaneToggle } from "./ExecutionLaneToggle";
import { PerpTradeBoxCexPill } from "./PerpTradeBoxCexPill";
import {
  formatDecimalUsd,
  type PerpsPreviewItem,
  type PerpsVenueId,
  venueDisplayName,
} from "./provider-groups";

const ONCHAIN_PERP_VENUES = new Set<PerpsVenueId>(["jupiter_perps", "gmtrade", "phoenix"]);

function formatFunding(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return "—";
  return `${bps > 0 ? "+" : ""}${bps.toFixed(2)} bps/hr`;
}

export interface PerpPreviewDetailsProps {
  readonly symbol: string;
  readonly active: PerpsPreviewItem & { readonly cexEdge?: PerpsCexEdge | null };
  readonly cexEdge?: PerpsCexEdge | null | undefined;
  readonly nowMs?: number | undefined;
  readonly busy: boolean;
  readonly executionMode: ExecutionMode;
  readonly onExecutionModeChange?: ((mode: ExecutionMode) => void) | undefined;
}

/** Live venue quote metrics + CEX basis pill + optional on-chain MEV Protect toggle. */
export function PerpPreviewDetails({
  symbol,
  active,
  cexEdge,
  nowMs,
  busy,
  executionMode,
  onExecutionModeChange,
}: PerpPreviewDetailsProps) {
  return (
    <>
      <PerpTradeBoxCexPill
        symbol={symbol}
        entryPriceUsd={active.entryPriceUsd}
        fundingHourlyBps={active.fundingHourlyBps}
        serverEdge={cexEdge !== undefined ? cexEdge : active.cexEdge}
        {...(nowMs === undefined ? {} : { nowMs })}
      />
      <dl className={styles["kv"]}>
        <dt>Venue</dt>
        <dd className={styles["kvProvider"]}>
          <span className={styles["providerName"]}>{venueDisplayName(active.venue)}</span>
          {active.savingsBpsVsNext != null && active.savingsBpsVsNext > 0 ? (
            <span className={styles["perpEdge"]}>
              saves {active.savingsBpsVsNext.toFixed(1)} bps
            </span>
          ) : null}
        </dd>
        <dt>Entry price</dt>
        <dd>{formatDecimalUsd(active.entryPriceUsd)}</dd>
        <dt>Est. fee</dt>
        <dd>{formatDecimalUsd(active.estimatedFeeUsd)}</dd>
        <dt>Funding / hr</dt>
        <dd>{formatFunding(active.fundingHourlyBps)}</dd>
        <dt>24h carry</dt>
        <dd>{formatDecimalUsd(active.carry24hUsd)}</dd>
        <dt>Est. liquidation</dt>
        <dd>{formatDecimalUsd(active.estLiquidationPriceUsd)}</dd>
        {onExecutionModeChange !== undefined && ONCHAIN_PERP_VENUES.has(active.venue) ? (
          <>
            <dt className={styles["kvMid"]}>Execution</dt>
            <dd className={styles["kvSlip"]}>
              <ExecutionLaneToggle
                value={executionMode}
                disabled={busy}
                onChange={onExecutionModeChange}
              />
            </dd>
          </>
        ) : null}
      </dl>
    </>
  );
}
