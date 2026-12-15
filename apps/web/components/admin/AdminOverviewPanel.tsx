"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { useAdmin } from "./AdminContext";
import shell from "./AdminShell.module.css";
import { bpsToPercentString } from "./rules-form";
import { formatUptime } from "./SystemHealthPanel";

function formatUsdCap(value: number | null): string {
  return value === null ? "Uncapped" : `$${value.toLocaleString()}`;
}

/** Clean executive overview at `/admin`: 4 clickable metric tiles + live rules & recent activity. */
export function AdminOverviewPanel() {
  const { snapshot, kpis } = useAdmin();
  if (snapshot === null || kpis === null) return null;

  const spotMissingKeys = snapshot.integrations.filter(
    (i) =>
      (i.category === "spot_aggregator" ||
        i.category === "spot_escrow" ||
        i.category === "spot_direct_amm") &&
      i.authStatus === "missing_key",
  ).length;
  const recentAudit = snapshot.audit.slice(0, 6);

  return (
    <div className={styles["console"]}>
      <section className={shell["metricGrid"]} aria-label="Operational metrics">
        <Link href="/admin/integrations" className={shell["metricCard"]}>
          <div className={shell["metricHead"]}>
            <span className={shell["metricLabel"]}>Spot Venues</span>
            <span className={shell["metricArrow"]} aria-hidden="true">
              →
            </span>
          </div>
          <span className={shell["metricValue"]}>
            {kpis.spotActive} / {kpis.spotTotal}
          </span>
          <span className={shell["metricMeta"]}>
            {snapshot.rules.pausedSources.length} paused · {spotMissingKeys} missing keys
          </span>
        </Link>

        <Link href="/admin/integrations" className={shell["metricCard"]}>
          <div className={shell["metricHead"]}>
            <span className={shell["metricLabel"]}>Perps Venues</span>
            <span className={shell["metricArrow"]} aria-hidden="true">
              →
            </span>
          </div>
          <span className={shell["metricValue"]}>
            {kpis.perpsActive} / {kpis.perpsTotal}
          </span>
          <span className={shell["metricMeta"]}>
            {snapshot.rules.perpsEnabled ? "Trading live" : "Disabled"} ·{" "}
            {snapshot.rules.perpsMaxLeverage === null
              ? "Venue limits"
              : `${snapshot.rules.perpsMaxLeverage}x cap`}
          </span>
        </Link>

        <Link href="/admin/rules" className={shell["metricCard"]}>
          <div className={shell["metricHead"]}>
            <span className={shell["metricLabel"]}>Fee &amp; Order Caps</span>
            <span className={shell["metricArrow"]} aria-hidden="true">
              →
            </span>
          </div>
          <span className={shell["metricValue"]}>
            {bpsToPercentString(snapshot.rules.maxProtocolFeeBps)}%
          </span>
          <span className={shell["metricMeta"]}>
            Order {formatUsdCap(snapshot.rules.maxOrderUsd)} · 24h{" "}
            {formatUsdCap(snapshot.rules.walletDailyUsd)}
          </span>
        </Link>

        <Link href="/admin/system" className={shell["metricCard"]}>
          <div className={shell["metricHead"]}>
            <span className={shell["metricLabel"]}>System</span>
            <span className={shell["metricArrow"]} aria-hidden="true">
              →
            </span>
          </div>
          <span className={shell["metricValue"]}>{formatUptime(snapshot.uptimeSec)}</span>
          <span className={shell["metricMeta"]}>
            {snapshot.overrides.length} overrides · {snapshot.system.totalOrders} orders
          </span>
        </Link>
      </section>

      <div className={shell["overviewGrid"]}>
        <section className={shell["overviewCard"]}>
          <div className={shell["overviewCardHead"]}>
            <h2>Guardrails</h2>
            <Link href="/admin/rules" className={shell["cardLink"]}>
              Configure →
            </Link>
          </div>
          <ul className={shell["statList"]}>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Spot Execution</span>
              <span
                className={cx(
                  styles["pill"],
                  snapshot.rules.ordersPaused ? styles["pillDown"] : styles["pillUp"],
                )}
              >
                {snapshot.rules.ordersPaused ? "Paused" : "Live"}
              </span>
            </li>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Max Protocol Fee</span>
              <span className={shell["statVal"]}>
                {bpsToPercentString(snapshot.rules.maxProtocolFeeBps)}%
              </span>
            </li>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Max Slippage</span>
              <span className={shell["statVal"]}>
                {bpsToPercentString(snapshot.rules.maxSlippageBps)}%
              </span>
            </li>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Perps Max Leverage</span>
              <span className={shell["statVal"]}>
                {snapshot.rules.perpsMaxLeverage === null
                  ? "Venue limits"
                  : `${snapshot.rules.perpsMaxLeverage}x`}
              </span>
            </li>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Gasless Sponsorship</span>
              <span
                className={cx(
                  styles["pill"],
                  snapshot.rules.gaslessEnabled ? styles["pillUp"] : styles["pillNeutral"],
                )}
              >
                {snapshot.rules.gaslessEnabled ? "On" : "Off"}
              </span>
            </li>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Verified Default</span>
              <span className={shell["statVal"]}>
                {snapshot.rules.verifiedTokensOnlyDefault ? "On" : "Off"}
              </span>
            </li>
          </ul>
        </section>

        <section className={shell["overviewCard"]}>
          <div className={shell["overviewCardHead"]}>
            <h2>Recent Changes</h2>
            <Link href="/admin/audit" className={shell["cardLink"]}>
              View all →
            </Link>
          </div>
          {recentAudit.length === 0 ? (
            <div className={shell["emptyCard"]}>No changes since boot.</div>
          ) : (
            <ul className={shell["statList"]}>
              {recentAudit.map((entry) => (
                <li key={entry.id} className={shell["statRow"]}>
                  <span className={shell["statKey"]}>{entry.action}</span>
                  <span className={shell["statVal"]}>
                    {entry.changes.length} {entry.changes.length === 1 ? "field" : "fields"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
