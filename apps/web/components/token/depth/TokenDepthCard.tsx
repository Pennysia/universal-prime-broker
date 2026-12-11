"use client";

/**
 * Multi-tier USDC price-impact depth ladder fetching `/api/v1/tokens/:mint/depth`:
 * displays `$100`, `$1,000`, `$10,000`, and `$50,000` order sizes with best provider,
 * estimated output, impact in bps, pure-SVG impact gauge, or explicit `Unavailable`.
 */

import { DASH, groupThousands } from "@upb/core/format";
import { useMemo } from "react";
import { providerProfile } from "../../../lib/providers/catalog";
import { cx } from "../../../lib/ui/cx";
import { Badge, type BadgeTone } from "../../ui/Badge";
import { ProviderLogo } from "../../ui/ProviderLogo";
import { type Column, Table } from "../../ui/Table";
import styles from "./Depth.module.css";
import {
  type DepthTier,
  formatImpactBps,
  formatRawBalance,
  type TokenDepthResponse,
} from "./types";
import { useDepthFetch } from "./useDepthFetch";

const IMPACT_BAR_W = 64;
const IMPACT_BAR_H = 8;
const IMPACT_CAP_BPS = 300;

function formatTierUsd(sizeUsd: number): string {
  if (!Number.isFinite(sizeUsd)) return DASH;
  return `$${groupThousands(String(Math.round(sizeUsd)))}`;
}

function impactTone(impactBps: number): BadgeTone {
  if (impactBps <= 15) return "positive";
  if (impactBps <= 75) return "neutral";
  if (impactBps <= 200) return "warn";
  return "negative";
}

function impactBarFill(impactBps: number): string {
  if (impactBps <= 15) return "var(--positive)";
  if (impactBps <= 75) return "var(--chart-s1)";
  if (impactBps <= 200) return "var(--warn)";
  return "var(--negative)";
}

function ImpactBar({ impactBps }: { readonly impactBps: number }) {
  const clamped = Math.max(0, Math.min(IMPACT_CAP_BPS, impactBps));
  const fillW =
    clamped === 0 ? 4 : Math.max(6, Math.round((clamped / IMPACT_CAP_BPS) * IMPACT_BAR_W));
  return (
    <svg
      className={styles["impactBarSvg"]}
      viewBox={`0 0 ${IMPACT_BAR_W} ${IMPACT_BAR_H}`}
      aria-hidden="true"
    >
      <rect
        x={0}
        y={0}
        width={IMPACT_BAR_W}
        height={IMPACT_BAR_H}
        rx={4}
        fill="var(--surface-raised)"
      />
      <rect
        x={0}
        y={0}
        width={fillW}
        height={IMPACT_BAR_H}
        rx={4}
        fill={impactBarFill(impactBps)}
      />
    </svg>
  );
}

export interface TokenDepthCardProps {
  readonly mint: string;
  readonly symbol: string;
  readonly decimals?: number | null;
  readonly initialData?: TokenDepthResponse | null;
  readonly className?: string;
}

export function TokenDepthCard({
  mint,
  symbol,
  decimals = null,
  initialData = null,
  className,
}: TokenDepthCardProps) {
  const url = `/api/v1/tokens/${encodeURIComponent(mint)}/depth`;
  const { status, data, error, reload } = useDepthFetch<TokenDepthResponse>(url, initialData);
  const tiers = data?.tiers ?? [];

  const columns: readonly Column<DepthTier>[] = useMemo(() => {
    const cols: Column<DepthTier>[] = [
      {
        id: "size",
        header: "Order size",
        cell: (tier) => (
          <span className={styles["mono"]}>
            {formatTierUsd(tier.sizeUsd)} <span className={styles["monoMuted"]}>USDC</span>
          </span>
        ),
      },
      {
        id: "provider",
        header: "Best route",
        cell: (tier) => {
          if (!tier.available || tier.provider === null) {
            return <span className={styles["unavailable"]}>Unavailable</span>;
          }
          const profile = providerProfile(tier.provider);
          const label = profile?.name ?? tier.provider;
          return (
            <span className={styles["providerCell"]}>
              <ProviderLogo provider={tier.provider} label={label} size={20} />
              <span>{label}</span>
            </span>
          );
        },
      },
    ];

    if (decimals !== null) {
      cols.push({
        id: "out",
        header: "Est. output",
        numeric: true,
        cell: (tier) =>
          tier.available && tier.outRaw !== null ? (
            <span className={styles["mono"]}>
              {formatRawBalance(tier.outRaw, decimals)} {symbol}
            </span>
          ) : (
            <span className={styles["unavailable"]}>{DASH}</span>
          ),
      });
    }

    cols.push({
      id: "impact",
      header: "Price impact",
      numeric: true,
      cell: (tier) => {
        if (!tier.available || tier.impactBps === null) {
          return <Badge tone="neutral">Unavailable</Badge>;
        }
        return (
          <span className={styles["impactCell"]}>
            <ImpactBar impactBps={tier.impactBps} />
            <Badge tone={impactTone(tier.impactBps)}>{formatImpactBps(tier.impactBps)}</Badge>
          </span>
        );
      },
    });

    return cols;
  }, [decimals, symbol]);

  return (
    <section
      className={cx(styles["sectionCard"], className)}
      aria-label={`${symbol} execution depth ladder`}
    >
      <div className={styles["sectionHead"]}>
        <h3 className={styles["sectionTitle"]}>Execution depth</h3>
        <span className={styles["sectionSub"]}>Live USDC → {symbol} quotes vs $100 baseline</span>
      </div>

      {status === "loading" ? (
        <div className={styles["emptyState"]} role="status">
          Quoting {symbol} execution depth…
        </div>
      ) : status === "error" ? (
        <div className={styles["emptyState"]} role="status">
          <span>Execution depth unavailable</span>
          {error ? <span className={styles["emptyReason"]}>{error}</span> : null}
          <button type="button" className={styles["retryBtn"]} onClick={reload}>
            Retry
          </button>
        </div>
      ) : tiers.length === 0 ? (
        <div className={styles["emptyState"]} role="status">
          No depth quotes available for {symbol}.
        </div>
      ) : (
        <Table
          label={`${symbol} price impact ladder`}
          columns={columns}
          rows={tiers}
          rowKey={(tier) => String(tier.sizeUsd)}
          rowTone={(tier) => (tier.available ? null : "muted")}
        />
      )}
    </section>
  );
}
