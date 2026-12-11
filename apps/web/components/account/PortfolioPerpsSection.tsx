"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import { Badge } from "../ui/Badge";
import styles from "./Account.module.css";
import {
  formatSignedUsdDecimal,
  formatUsdDecimal,
  PERPS_ACCOUNT_VENUE_LABELS,
  type PerpsAccountPositionWire,
  type PerpsAccountWire,
  parseSignedUsdE18,
  perpManageHref,
} from "./perps-account-api";

export interface PortfolioPerpsSectionProps {
  readonly connected: boolean;
  readonly account: PerpsAccountWire | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRetry?: (() => void) | undefined;
}

function pnlToneClass(text: string | null): string | undefined {
  const val = parseSignedUsdE18(text);
  if (val === null || val === 0n) return undefined;
  return val > 0n ? styles["metricPositive"] : styles["metricNegative"];
}

function formatBaseSize(sizeBase: string): string {
  const trimmed = sizeBase.trim();
  return trimmed === "" ? DASH : trimmed;
}

function PositionRow({ position }: { readonly position: PerpsAccountPositionWire }) {
  const venueName = PERPS_ACCOUNT_VENUE_LABELS[position.venue];
  const href = perpManageHref(position.symbol, 5);
  return (
    <tr>
      <td>
        <div className={styles["pairCell"]}>
          <span className={styles["pairTitle"]}>{position.symbol}-PERP</span>
          <span className={styles["pairSub"]}>
            {venueName} · {position.isolated ? "Isolated" : "Cross"}
          </span>
        </div>
      </td>
      <td>
        <Badge tone={position.side === "long" ? "positive" : "negative"}>
          {position.side === "long" ? "Long" : "Short"}
        </Badge>
      </td>
      <td className={styles["numeric"]}>{formatBaseSize(position.sizeBase)}</td>
      <td className={styles["numeric"]}>{formatUsdDecimal(position.entryPriceUsd)}</td>
      <td className={styles["numeric"]}>{formatUsdDecimal(position.markPriceUsd)}</td>
      <td className={styles["numeric"]}>{formatUsdDecimal(position.collateralUsd)}</td>
      <td className={cx(styles["numeric"], pnlToneClass(position.unrealizedPnlUsd))}>
        {formatSignedUsdDecimal(position.unrealizedPnlUsd)}
      </td>
      <td className={cx(styles["numeric"], pnlToneClass(position.fundingUsd))}>
        {formatSignedUsdDecimal(position.fundingUsd)}
      </td>
      <td className={styles["numeric"]}>{formatUsdDecimal(position.liquidationPriceUsd)}</td>
      <td className={styles["numeric"]}>
        <Link href={href} className={styles["orderLink"]}>
          Manage / Trade →
        </Link>
      </td>
    </tr>
  );
}

/** Live perpetual positions & venue equity summary for `/portfolio`. */
export function PortfolioPerpsSection({
  connected,
  account,
  loading,
  error,
  onRetry,
}: PortfolioPerpsSectionProps) {
  return (
    <section
      id="portfolio-panel-positions"
      role="tabpanel"
      aria-labelledby="portfolio-tab-positions"
      className={styles["card"]}
    >
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 className={styles["cardTitle"]}>Perp positions</h2>
          {account !== null ? (
            <Badge tone="neutral">
              {account.positions.length} {account.positions.length === 1 ? "open" : "open"}
            </Badge>
          ) : null}
        </div>
        <Link href="/perps" className={styles["csvLink"]}>
          Open Perps terminal →
        </Link>
      </div>

      {account !== null && account.venues.length > 0 ? (
        <ul className={styles["venuePills"]} aria-label="Perp venue account status">
          {account.venues.map((venue) => {
            const label = PERPS_ACCOUNT_VENUE_LABELS[venue.venue];
            return (
              <li key={venue.venue} className={styles["venuePill"]}>
                <span className={styles["venuePillName"]}>{label}</span>
                {venue.ok ? (
                  <span className={styles["venuePillMeta"]}>
                    {venue.initialized
                      ? `${formatUsdDecimal(venue.collateralUsd)} · ${venue.positionCount} pos`
                      : "No account ($0)"}
                  </span>
                ) : (
                  <span className={styles["venuePillWarn"]}>Unavailable</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {!connected ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyTitle"]}>Connect a wallet to view perp positions</p>
          <p className={styles["emptyBody"]}>
            Pennysia reads public perpetual margin accounts across Pacifica and Phoenix Perps with
            zero custody.
          </p>
        </div>
      ) : error !== null && account === null ? (
        <div className={styles["emptyState"]} role="alert">
          <p className={styles["emptyTitle"]}>{error}</p>
          {onRetry !== undefined ? (
            <div className={styles["actions"]}>
              <button type="button" className={styles["ghostBtn"]} onClick={onRetry}>
                Retry
              </button>
            </div>
          ) : null}
        </div>
      ) : loading && account === null ? (
        <div className={styles["emptyState"]} role="status">
          <p className={styles["emptyBody"]}>Loading live perpetual positions…</p>
        </div>
      ) : account === null || account.positions.length === 0 ? (
        <div className={styles["emptyState"]}>
          <p className={styles["emptyTitle"]}>No open perpetual positions</p>
          <p className={styles["emptyBody"]}>
            Open perp positions across Pacifica and Phoenix Perps appear here with live entry, mark,
            unrealized PnL, funding, and liquidation prices.
          </p>
          <div className={styles["actions"]}>
            <Link href="/perps" className={styles["ghostBtn"]}>
              Explore Solana Perps →
            </Link>
          </div>
        </div>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col">Side</th>
                <th scope="col" className={styles["numeric"]}>
                  Size
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Entry
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Mark
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Margin
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Unrealized PnL
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Funding
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Liq. price
                </th>
                <th scope="col" className={styles["numeric"]}>
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {account.positions.map((pos) => (
                <PositionRow key={`${pos.venue}-${pos.symbol}-${pos.side}`} position={pos} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
