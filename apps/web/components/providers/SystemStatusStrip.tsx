"use client";

import type { MetaView } from "@upb/core/contract/meta";
import { type ReactNode, useState } from "react";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import explorePageStyles from "../pages/ExplorePage.module.css";
import styles from "./providers.module.css";

function formatSolCompact(raw: bigint | null): string {
  if (raw === null) return "—";
  const whole = raw / 1_000_000_000n;
  const frac = (raw % 1_000_000_000n).toString().padStart(9, "0").slice(0, 5);
  return `${whole.toString()}.${frac} SOL`;
}

export interface SystemStatusStripProps {
  readonly meta: MetaView | null;
  readonly hasError: boolean;
  readonly directAmmCount: number;
  readonly perpsVenueCount: number;
  readonly livePerpMarkets: number | null;
}

interface StatusCellProps {
  readonly id: string;
  readonly label: string;
  readonly value: ReactNode;
  readonly info: string;
  readonly open: boolean;
  readonly onToggle: (id: string) => void;
  readonly onClose: () => void;
}

function StatusCell({ id, label, value, info, open, onToggle, onClose }: StatusCellProps) {
  const tipId = `provider-status-tip-${id}`;
  return (
    <div className={explorePageStyles["catStat"]}>
      <dt className={explorePageStyles["catStatHead"]}>
        <span>{label}</span>
        <button
          type="button"
          className={explorePageStyles["catStatInfoBtn"]}
          aria-label={`About ${label}`}
          aria-describedby={tipId}
          aria-expanded={open}
          onClick={() => onToggle(id)}
          onBlur={onClose}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          <span id={tipId} role="tooltip" className={explorePageStyles["catStatTip"]}>
            {info}
          </span>
        </button>
      </dt>
      <dd className={explorePageStyles["catStatVal"]}>{value}</dd>
    </div>
  );
}

/**
 * 4-figure live providers status strip underneath the Providers category row, matching
 * ExploreCategoryStats' exact hairline grid, typography, and hover/tap info popovers.
 */
export function SystemStatusStrip({
  meta,
  hasError,
  directAmmCount,
  perpsVenueCount,
  livePerpMarkets,
}: SystemStatusStripProps) {
  const [openTip, setOpenTip] = useState<string | null>(null);
  const activeProviders = meta ? meta.providers.filter((p) => p.enabled).length : null;
  const marketOk = meta?.plan.state === "resolved";
  const ordersOk = meta?.capabilities.orders ?? false;

  const overallTone = hasError
    ? "down"
    : meta === null || meta.plan.state === "unresolved"
      ? "checking"
      : marketOk && ordersOk
        ? "up"
        : "warn";

  const overallLabel =
    overallTone === "down"
      ? "Unavailable"
      : overallTone === "checking"
        ? "Checking"
        : overallTone === "up"
          ? "Operational"
          : "Degraded";

  const feedsText =
    meta === null || meta.plan.state === "unresolved" ? "Checking" : marketOk ? "Live" : "Limited";
  const execText = meta === null ? "Checking" : ordersOk ? "Ready" : "Paused";
  const rentText = formatSolCompact(meta?.rent["spl-token"] ?? null);
  const totalVenues = PROVIDER_PROFILES.length + directAmmCount + perpsVenueCount;

  const toggleTip = (id: string) => {
    setOpenTip((prev) => (prev === id ? null : id));
  };
  const closeTip = () => setOpenTip(null);

  return (
    <section
      id="status"
      className={explorePageStyles["catOverview"]}
      aria-label="Live system status"
    >
      <dl className={explorePageStyles["catStats"]}>
        <StatusCell
          id="health"
          label="System status"
          value={
            <span className={styles["statusValRow"]}>
              <span
                className={cx(
                  styles["statusDot"],
                  overallTone === "up" && styles["statusDotUp"],
                  overallTone === "warn" && styles["statusDotWarn"],
                  overallTone === "down" && styles["statusDotDown"],
                )}
                aria-hidden="true"
              />
              <span>{overallLabel}</span>
            </span>
          }
          info={`Feeds: ${feedsText} · Execution: ${execText} · Account rent: ${rentText}`}
          open={openTip === "health"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
        <StatusCell
          id="venues"
          label="Venues"
          value={totalVenues}
          info={`${PROVIDER_PROFILES.length} spot providers · ${directAmmCount} direct on-chain AMMs · ${perpsVenueCount} perpetuals venues`}
          open={openTip === "venues"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
        <StatusCell
          id="spot"
          label="Spot"
          value={
            activeProviders === null
              ? `${PROVIDER_PROFILES.length}`
              : `${activeProviders} / ${PROVIDER_PROFILES.length}`
          }
          info={`Live quoting spot aggregators, RFQ market makers, and AMM routers (+ ${directAmmCount} direct on-chain Solana AMMs)`}
          open={openTip === "spot"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
        <StatusCell
          id="perps"
          label="Perps"
          value={perpsVenueCount}
          info={
            livePerpMarkets !== null
              ? `${perpsVenueCount} integrated perpetuals venues · ${livePerpMarkets.toLocaleString("en-US")} live markets`
              : `${perpsVenueCount} integrated Solana & omnichain perpetuals venues`
          }
          open={openTip === "perps"}
          onToggle={toggleTip}
          onClose={closeTip}
        />
      </dl>
    </section>
  );
}
