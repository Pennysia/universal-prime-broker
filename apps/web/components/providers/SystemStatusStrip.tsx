"use client";

import type { MetaView } from "@upb/core/contract/meta";
import { useId, useState } from "react";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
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

/** Single-row operational status bar at `/providers#status` (zero redundant KPI slabs). */
export function SystemStatusStrip({
  meta,
  hasError,
  directAmmCount,
  perpsVenueCount,
  livePerpMarkets,
}: SystemStatusStripProps) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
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
      ? "Service unavailable"
      : overallTone === "checking"
        ? "Checking live status"
        : overallTone === "up"
          ? "All systems operational"
          : "Partial degradation";

  const totalVenues = PROVIDER_PROFILES.length + directAmmCount + perpsVenueCount;

  const items: readonly { readonly label: string; readonly value: string }[] = [
    { label: "Venues", value: String(totalVenues) },
    {
      label: "Spot",
      value:
        activeProviders === null
          ? `${PROVIDER_PROFILES.length}`
          : `${activeProviders} / ${PROVIDER_PROFILES.length}`,
    },
    { label: "Direct AMMs", value: String(directAmmCount) },
    {
      label: "Perps",
      value:
        livePerpMarkets !== null
          ? `${perpsVenueCount} (${livePerpMarkets.toLocaleString("en-US")})`
          : String(perpsVenueCount),
    },
    {
      label: "Feeds",
      value:
        meta === null || meta.plan.state === "unresolved" ? "…" : marketOk ? "Live" : "Limited",
    },
    {
      label: "Execution",
      value: meta === null ? "…" : ordersOk ? "Ready" : "Paused",
    },
    {
      label: "Account rent",
      value: formatSolCompact(meta?.rent["spl-token"] ?? null),
    },
  ];

  return (
    <section
      id="status"
      className={styles["statusBar"]}
      data-open={open ? "true" : "false"}
      aria-label="Live system status"
    >
      <button
        type="button"
        className={styles["statusLead"]}
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span
          className={cx(
            styles["statusDot"],
            overallTone === "up" && styles["statusDotUp"],
            overallTone === "warn" && styles["statusDotWarn"],
            overallTone === "down" && styles["statusDotDown"],
          )}
          aria-hidden="true"
        />
        <span className={styles["statusText"]}>{overallLabel}</span>
        <svg
          className={styles["statusChev"]}
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      <div id={detailsId} className={styles["statusDetails"]} data-open={open ? "true" : "false"}>
        <div className={styles["statusDetailsInner"]}>
          <dl className={styles["statusMetrics"]}>
            {items.map((item) => (
              <div key={item.label} className={styles["statusMetric"]}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
