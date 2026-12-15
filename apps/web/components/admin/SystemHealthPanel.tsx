"use client";

import type { AdminPolicyField, AdminPolicyRules, AdminSystemInfo } from "@upb/core/contract/admin";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { CoinGeckoCreditGauge } from "./CoinGeckoCreditGauge";
import { formatRuleValue } from "./rules-form";

export interface SystemHealthPanelProps {
  readonly system: AdminSystemInfo;
  readonly uptimeSec: number;
  readonly generatedAt: number;
  readonly rules: AdminPolicyRules;
  readonly defaults: AdminPolicyRules;
  readonly overrides: readonly AdminPolicyField[];
}

export function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${s % 60}s`;
  return `${s}s`;
}

/**
 * Environment summary (store modes, RPC count, CoinGecko tier, order counters)
 * plus a live overrides diff table comparing .env defaults against current live values.
 */
export function SystemHealthPanel({
  system,
  uptimeSec,
  generatedAt,
  rules,
  defaults,
  overrides,
}: SystemHealthPanelProps) {
  return (
    <section className={styles["panel"]} aria-label="System and health summary">
      <div className={styles["surfaceCard"]}>
        <div className={styles["cardHeader"]}>
          <h2>Runtime Environment</h2>
          <div className={styles["fieldLabelRow"]}>
            <time className={styles["metaTag"]} dateTime={new Date(generatedAt).toISOString()}>
              {new Date(generatedAt)
                .toISOString()
                .replace("T", " ")
                .replace(/\.\d{3}Z$/, " UTC")}
            </time>
            <span
              className={cx(
                styles["pill"],
                system.internalTokenConfigured ? styles["pillUp"] : styles["pillWarn"],
              )}
            >
              {system.internalTokenConfigured ? "Token active" : "Token unset"}
            </span>
          </div>
        </div>

        <div className={styles["envGrid"]}>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>Environment</span>
            <span className={styles["envVal"]}>{system.nodeEnv}</span>
          </div>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>Process Uptime</span>
            <span className={styles["envVal"]}>{formatUptime(uptimeSec)}</span>
          </div>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>Order Store Mode</span>
            <span className={styles["envVal"]}>{system.orderStoreMode}</span>
          </div>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>Rate-Limit Store Mode</span>
            <span className={styles["envVal"]}>{system.rateLimitStoreMode}</span>
          </div>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>Solana RPC Endpoints</span>
            <span className={styles["envVal"]}>{system.rpcEndpointCount}</span>
          </div>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>CoinGecko Tier</span>
            <span className={styles["envVal"]}>{system.coingeckoTier}</span>
          </div>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>Total Orders</span>
            <span className={styles["envVal"]}>{system.totalOrders.toLocaleString()}</span>
          </div>
          <div className={styles["envCard"]}>
            <span className={styles["envLabel"]}>Active Orders</span>
            <span className={styles["envVal"]}>{system.activeOrders.toLocaleString()}</span>
          </div>
        </div>
      </div>

      <CoinGeckoCreditGauge keyInfo={system.coingeckoKeyInfo ?? null} tier={system.coingeckoTier} />

      <div className={styles["surfaceCard"]}>
        <div className={styles["cardHeader"]}>
          <h2>Active Runtime Overrides ({overrides.length})</h2>
        </div>

        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Env Default</th>
                <th scope="col">Live</th>
              </tr>
            </thead>
            <tbody>
              {overrides.length === 0 ? (
                <tr>
                  <td colSpan={3} className={styles["emptyState"]}>
                    All fields match <code>.env</code> defaults.
                  </td>
                </tr>
              ) : (
                overrides.map((field) => (
                  <tr key={field}>
                    <td className={styles["metricCell"]}>{field}</td>
                    <td className={styles["diffCell"]}>{formatRuleValue(field, defaults)}</td>
                    <td className={styles["diffCell"]}>
                      <span className={cx(styles["pill"], styles["pillWarn"])}>
                        {formatRuleValue(field, rules)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
