"use client";

import type { AdminPolicyField, AdminPolicyRules } from "@upb/core/contract/admin";
import { ADMIN_CONFIG_SPECS } from "@upb/core/contract/config-registry";
import {
  type AdminFeatureItem,
  type ControlOwner,
  type FeatureCategory,
  type FeatureLiveStatus,
  PLATFORM_FEATURES,
} from "@upb/core/contract/feature-registry";
import { USER_CONFIG_SPECS } from "@upb/core/contract/user-config-registry";
import { useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { AdminControlsTable, UserSettingsTable } from "./FeaturesConfigTables";

type CatalogTab = "features" | "user_config" | "admin_config";

const CATEGORY_LABEL: Readonly<Record<FeatureCategory, string>> = {
  spot_execution: "Spot",
  perps_execution: "Perps",
  market_intelligence: "Intelligence",
  wallet_portfolio: "Wallet & Desk",
  security_infra: "Security & Infra",
};

const OWNER_LABEL: Readonly<Record<ControlOwner, string>> = {
  user: "User",
  admin: "Admin",
  both: "User + Admin",
  system: "System",
};

const STATUS_LABEL: Readonly<Record<FeatureLiveStatus, string>> = {
  live: "Live",
  optional: "Optional",
  disabled: "Disabled",
};

export interface FeaturesCatalogPanelProps {
  readonly features: readonly AdminFeatureItem[];
  readonly rules: AdminPolicyRules;
  readonly overrides: readonly AdminPolicyField[];
}

/** Living catalog of shipped features, user-configurable settings, and admin controls. */
export function FeaturesCatalogPanel({ features, rules, overrides }: FeaturesCatalogPanelProps) {
  const [tab, setTab] = useState<CatalogTab>("features");
  const [query, setQuery] = useState("");
  const overrideSet = useMemo(() => new Set<string>(overrides), [overrides]);
  const q = query.trim().toLowerCase();

  const resolvedFeatures: readonly AdminFeatureItem[] = useMemo(
    () =>
      features.length > 0
        ? features
        : PLATFORM_FEATURES.map((f) => ({
            ...f,
            controlledBy: [...f.controlledBy],
            status: "live" as const,
            detail: "Registered",
          })),
    [features],
  );

  const filteredFeatures = useMemo(
    () =>
      q === ""
        ? resolvedFeatures
        : resolvedFeatures.filter(
            (f) =>
              f.name.toLowerCase().includes(q) ||
              f.id.toLowerCase().includes(q) ||
              f.summary.toLowerCase().includes(q) ||
              f.surface.toLowerCase().includes(q) ||
              f.controlledBy.some((c) => c.toLowerCase().includes(q)),
          ),
    [resolvedFeatures, q],
  );

  const filteredUserSpecs = useMemo(
    () =>
      q === ""
        ? USER_CONFIG_SPECS
        : USER_CONFIG_SPECS.filter(
            (u) =>
              u.name.toLowerCase().includes(q) ||
              u.id.toLowerCase().includes(q) ||
              u.surface.toLowerCase().includes(q) ||
              u.values.toLowerCase().includes(q) ||
              (u.adminCap?.toLowerCase().includes(q) ?? false),
          ),
    [q],
  );

  const filteredAdminSpecs = useMemo(
    () =>
      q === ""
        ? ADMIN_CONFIG_SPECS
        : ADMIN_CONFIG_SPECS.filter(
            (a) =>
              a.label.toLowerCase().includes(q) ||
              a.key.toLowerCase().includes(q) ||
              a.summary.toLowerCase().includes(q),
          ),
    [q],
  );

  return (
    <section className={styles["panel"]} aria-label="Features and configuration catalog">
      <div className={styles["panelToolbar"]}>
        <div className={styles["searchWrap"]}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search feature, setting, rule, or env key…"
            aria-label="Search features and configuration"
            className={styles["searchInput"]}
          />
        </div>
        <fieldset className={styles["filterPills"]} aria-label="Catalog sections">
          {(
            [
              ["features", "Features", resolvedFeatures.length],
              ["user_config", "User Settings", USER_CONFIG_SPECS.length],
              ["admin_config", "Admin Controls", ADMIN_CONFIG_SPECS.length],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={cx(styles["filterPill"], tab === id && styles["filterPillActive"])}
            >
              <span>{label}</span>
              <span className={styles["metaTag"]}>{count}</span>
            </button>
          ))}
        </fieldset>
      </div>

      {tab === "features" ? (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">Domain</th>
                <th scope="col">Surface</th>
                <th scope="col">Control</th>
                <th scope="col">Governed By</th>
                <th scope="col" className={styles["alignRight"]}>
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredFeatures.length === 0 ? (
                <tr>
                  <td colSpan={6} className={styles["emptyState"]}>
                    No features matching &ldquo;{query}&rdquo;.
                  </td>
                </tr>
              ) : (
                filteredFeatures.map((item) => {
                  const statusTone =
                    item.status === "live"
                      ? styles["pillUp"]
                      : item.status === "optional"
                        ? styles["pillSafe"]
                        : styles["pillWarn"];
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className={styles["nameStack"]}>
                          <span className={styles["itemName"]}>{item.name}</span>
                          <span className={styles["itemId"]}>{item.summary}</span>
                        </div>
                      </td>
                      <td>
                        <span className={cx(styles["pill"], styles["pillNeutral"])}>
                          {CATEGORY_LABEL[item.category]}
                        </span>
                      </td>
                      <td>
                        <code className={styles["envChip"]}>{item.surface}</code>
                      </td>
                      <td>
                        <span className={cx(styles["pill"], styles["pillNeutral"])}>
                          {OWNER_LABEL[item.owner]}
                        </span>
                      </td>
                      <td>
                        <div className={styles["envList"]}>
                          {item.controlledBy.map((key) => (
                            <code key={key} className={styles["envChip"]}>
                              {key}
                            </code>
                          ))}
                        </div>
                      </td>
                      <td className={styles["alignRight"]} title={item.detail}>
                        <div className={styles["nameStack"]}>
                          <span className={cx(styles["pill"], statusTone)}>
                            {STATUS_LABEL[item.status]}
                          </span>
                          <span className={styles["itemId"]}>{item.detail}</span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : tab === "user_config" ? (
        <UserSettingsTable specs={filteredUserSpecs} query={query} />
      ) : (
        <AdminControlsTable
          specs={filteredAdminSpecs}
          rules={rules}
          overrideSet={overrideSet}
          query={query}
        />
      )}
    </section>
  );
}
