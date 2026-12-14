"use client";

import Link from "next/link";
import styles from "./AdminConsole.module.css";
import { useAdmin } from "./AdminContext";
import shell from "./AdminShell.module.css";
import { bpsToPercentString } from "./rules-form";
import { formatUptime } from "./SystemHealthPanel";

function formatUsdCap(value: number | null): string {
  return value === null ? "Uncapped" : `$${value.toLocaleString()}`;
}

/** Executive overview dashboard at `/admin`: KPI strip, live guardrails summary, and quick jumps. */
export function AdminOverviewPanel() {
  const { snapshot, kpis } = useAdmin();
  if (snapshot === null || kpis === null) return null;

  const missingKeys = snapshot.integrations.filter((i) => i.authStatus === "missing_key").length;
  const pausedVenues = snapshot.integrations.filter((i) => i.paused).length;
  const recentAudit = snapshot.audit.slice(0, 5);

  return (
    <div className={styles["console"]}>
      <section className={styles["kpiGrid"]} aria-label="Operational metrics">
        <div className={styles["kpiCard"]}>
          <span className={styles["kpiLabel"]}>Active Spot Venues</span>
          <span className={styles["kpiValue"]}>
            {kpis.spotActive} / {kpis.spotTotal}
          </span>
          <span className={styles["kpiSub"]}>{snapshot.rules.pausedSources.length} paused</span>
        </div>
        <div className={styles["kpiCard"]}>
          <span className={styles["kpiLabel"]}>Active Perps Venues</span>
          <span className={styles["kpiValue"]}>
            {kpis.perpsActive} / {kpis.perpsTotal}
          </span>
          <span className={styles["kpiSub"]}>
            {snapshot.rules.perpsEnabled ? "Perps enabled" : "Perps disabled"}
          </span>
        </div>
        <div className={styles["kpiCard"]}>
          <span className={styles["kpiLabel"]}>Infra & Data</span>
          <span className={styles["kpiValue"]}>
            {kpis.infraConfigured} / {kpis.infraTotal}
          </span>
          <span className={styles["kpiSub"]}>{missingKeys} missing keys total</span>
        </div>
        <div className={styles["kpiCard"]}>
          <span className={styles["kpiLabel"]}>Protocol Fee Cap</span>
          <span className={styles["kpiValue"]}>
            {bpsToPercentString(snapshot.rules.maxProtocolFeeBps)}%
          </span>
          <span className={styles["kpiSub"]}>Hard ceiling 1.00%</span>
        </div>
        <div className={styles["kpiCard"]}>
          <span className={styles["kpiLabel"]}>Max Single Order</span>
          <span className={styles["kpiValue"]}>{formatUsdCap(snapshot.rules.maxOrderUsd)}</span>
          <span className={styles["kpiSub"]}>
            24h cap: {formatUsdCap(snapshot.rules.walletDailyUsd)}
          </span>
        </div>
        <div className={styles["kpiCard"]}>
          <span className={styles["kpiLabel"]}>Runtime Overrides</span>
          <span className={styles["kpiValue"]}>{snapshot.overrides.length}</span>
          <span className={styles["kpiSub"]}>{pausedVenues} paused integrations</span>
        </div>
        <div className={styles["kpiCard"]}>
          <span className={styles["kpiLabel"]}>Uptime & Orders</span>
          <span className={styles["kpiValue"]}>{formatUptime(snapshot.uptimeSec)}</span>
          <span className={styles["kpiSub"]}>
            {snapshot.system.activeOrders} active · {snapshot.system.totalOrders} total
          </span>
        </div>
      </section>

      <div className={shell["overviewGrid"]}>
        <section className={shell["overviewCard"]}>
          <div className={shell["overviewCardHead"]}>
            <h2>Active Execution Rules</h2>
            <Link href="/admin/rules" className={shell["cardLink"]}>
              Edit rules →
            </Link>
          </div>
          <ul className={shell["statList"]}>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Spot Execution</span>
              <span className={shell["statVal"]}>
                {snapshot.rules.ordersPaused ? "PAUSED" : "LIVE"}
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
                  ? "Uncapped"
                  : `${snapshot.rules.perpsMaxLeverage}x`}
              </span>
            </li>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Gasless Sponsorship</span>
              <span className={shell["statVal"]}>
                {snapshot.rules.gaslessEnabled ? "Enabled" : "Disabled"}
              </span>
            </li>
            <li className={shell["statRow"]}>
              <span className={shell["statKey"]}>Verified Tokens Default</span>
              <span className={shell["statVal"]}>
                {snapshot.rules.verifiedTokensOnlyDefault ? "On" : "Off"}
              </span>
            </li>
          </ul>
        </section>

        <section className={shell["overviewCard"]}>
          <div className={shell["overviewCardHead"]}>
            <h2>Recent Operator Changes</h2>
            <Link href="/admin/audit" className={shell["cardLink"]}>
              Full audit log →
            </Link>
          </div>
          {recentAudit.length === 0 ? (
            <p className={styles["fieldHint"]}>
              No runtime overrides applied since server boot. All rules match `.env` defaults.
            </p>
          ) : (
            <ul className={shell["statList"]}>
              {recentAudit.map((entry) => (
                <li key={entry.id} className={shell["statRow"]}>
                  <span className={shell["statKey"]}>{entry.action}</span>
                  <span className={shell["statVal"]}>
                    {entry.changes.length} change{entry.changes.length === 1 ? "" : "s"}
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
