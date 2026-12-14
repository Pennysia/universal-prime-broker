"use client";

import type {
  AdminAuthStatus,
  AdminIntegrationCategory,
  AdminIntegrationItem,
  AdminToggleSourceKind,
} from "@upb/core/contract/admin";
import type { ProviderId } from "@upb/core/model/offer";
import { useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { PerpsVenueLogo, ProviderLogo } from "../ui/ProviderLogo";
import styles from "./AdminConsole.module.css";
import { AdminSwitch } from "./AdminSwitch";

type CategoryFilter = "all" | AdminIntegrationCategory;

const CATEGORY_FILTERS: readonly { readonly id: CategoryFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "spot_aggregator", label: "Spot Aggregators" },
  { id: "spot_escrow", label: "Escrow Intents" },
  { id: "spot_direct_amm", label: "Direct AMMs" },
  { id: "perps_venue", label: "Perps Venues" },
  { id: "infrastructure", label: "Infrastructure" },
];

const CATEGORY_LABEL: Readonly<Record<AdminIntegrationCategory, string>> = {
  spot_aggregator: "Spot Aggregator",
  spot_escrow: "Escrow Intent",
  spot_direct_amm: "Direct AMM",
  perps_venue: "Perps Venue",
  infrastructure: "Infrastructure",
};

const AUTH_LABEL: Readonly<Record<AdminAuthStatus, string>> = {
  configured: "Configured",
  keyless: "Keyless",
  missing_key: "Missing Key",
};

export interface IntegrationsPanelProps {
  readonly integrations: readonly AdminIntegrationItem[];
  readonly busyId: string | null;
  readonly onToggle: (id: string, kind: AdminToggleSourceKind, paused: boolean) => void;
}

export function filterIntegrations(
  integrations: readonly AdminIntegrationItem[],
  category: CategoryFilter,
  query: string,
): AdminIntegrationItem[] {
  const q = query.trim().toLowerCase();
  return integrations.filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    if (q === "") return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q) ||
      item.kind.toLowerCase().includes(q) ||
      item.notes.toLowerCase().includes(q) ||
      item.envKeys.some((k) => k.toLowerCase().includes(q))
    );
  });
}

function toggleKindFor(item: AdminIntegrationItem): AdminToggleSourceKind | null {
  if (
    item.category === "spot_aggregator" ||
    item.category === "spot_escrow" ||
    item.category === "spot_direct_amm"
  ) {
    return "spot";
  }
  if (item.category === "perps_venue") return "perps";
  return null;
}

function IntegrationMark({ item }: { readonly item: AdminIntegrationItem }) {
  if (item.category === "perps_venue") {
    return <PerpsVenueLogo venue={item.id} label={item.name} size={22} />;
  }
  if (item.category !== "infrastructure") {
    return <ProviderLogo provider={item.id as ProviderId} label={item.name} size={22} />;
  }
  return (
    <span className={cx(styles["pill"], styles["pillNeutral"])} aria-hidden="true">
      {item.name.slice(0, 2).toUpperCase()}
    </span>
  );
}

/**
 * Searchable, filterable inventory of every spot provider, perps venue, and infrastructure service
 * with live Pause / Enable animated switches and strictly non-secret env variable names.
 */
export function IntegrationsPanel({ integrations, busyId, onToggle }: IntegrationsPanelProps) {
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    const map: Record<CategoryFilter, number> = {
      all: integrations.length,
      spot_aggregator: 0,
      spot_escrow: 0,
      spot_direct_amm: 0,
      perps_venue: 0,
      infrastructure: 0,
    };
    for (const item of integrations) map[item.category] += 1;
    return map;
  }, [integrations]);

  const filtered = useMemo(
    () => filterIntegrations(integrations, category, query),
    [integrations, category, query],
  );

  return (
    <section className={styles["panel"]} aria-label="Integrations inventory">
      <div className={styles["panelToolbar"]}>
        <div className={styles["searchWrap"]}>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by provider, venue, env var, or notes…"
            aria-label="Search integrations"
            className={styles["searchInput"]}
          />
        </div>
        <fieldset className={styles["filterPills"]} aria-label="Category filters">
          {CATEGORY_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              aria-pressed={category === filter.id}
              onClick={() => setCategory(filter.id)}
              className={cx(
                styles["filterPill"],
                category === filter.id && styles["filterPillActive"],
              )}
            >
              <span>{filter.label}</span>
              <span>({counts[filter.id]})</span>
            </button>
          ))}
        </fieldset>
      </div>

      <div className={styles["tableWrap"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Integration</th>
              <th scope="col">Category</th>
              <th scope="col">Credentials</th>
              <th scope="col">Env Variables</th>
              <th scope="col">Execution Notes</th>
              <th scope="col">Live Metrics</th>
              <th scope="col">Live Control</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className={styles["emptyState"]}>
                  No integrations match &ldquo;{query}&rdquo; in this category.
                </td>
              </tr>
            ) : (
              filtered.map((item) => {
                const toggleKind = toggleKindFor(item);
                const authTone =
                  item.authStatus === "configured"
                    ? styles["pillUp"]
                    : item.authStatus === "keyless"
                      ? styles["pillSafe"]
                      : styles["pillWarn"];
                return (
                  <tr key={`${item.category}:${item.id}`}>
                    <td>
                      <div className={styles["nameCell"]}>
                        <IntegrationMark item={item} />
                        <div className={styles["nameStack"]}>
                          <span className={styles["itemName"]}>{item.name}</span>
                          <span className={styles["itemId"]}>{item.id}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={cx(styles["pill"], styles["pillNeutral"])}>
                        {CATEGORY_LABEL[item.category]}
                      </span>
                    </td>
                    <td>
                      <span className={cx(styles["pill"], authTone)}>
                        {AUTH_LABEL[item.authStatus]}
                      </span>
                    </td>
                    <td>
                      {item.envKeys.length === 0 ? (
                        <span className={styles["itemId"]}>None required</span>
                      ) : (
                        <div className={styles["envList"]}>
                          {item.envKeys.map((key) => (
                            <code key={key} className={styles["envChip"]}>
                              {key}
                            </code>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className={styles["noteCell"]}>{item.notes}</td>
                    <td className={styles["metricCell"]}>
                      {item.metrics === null ? (
                        <span className={styles["itemId"]}>—</span>
                      ) : (
                        <span>
                          {item.metrics.ok} ok ·{" "}
                          <span
                            className={item.metrics.errors > 0 ? styles["metricErr"] : undefined}
                          >
                            {item.metrics.errors} err
                          </span>
                          {item.metrics.avgMs !== null
                            ? ` · ${Math.round(item.metrics.avgMs)}ms`
                            : ""}
                        </span>
                      )}
                    </td>
                    <td>
                      {toggleKind !== null ? (
                        <AdminSwitch
                          checked={!item.paused}
                          busy={busyId === item.id}
                          showStateText
                          onLabel={item.active ? "Active" : "Enabled"}
                          offLabel="Paused"
                          label={`Toggle ${item.name}`}
                          onChange={(nextEnabled) => onToggle(item.id, toggleKind, !nextEnabled)}
                        />
                      ) : (
                        <span
                          className={cx(
                            styles["pill"],
                            item.active ? styles["pillUp"] : styles["pillNeutral"],
                          )}
                        >
                          {item.active ? "Running" : "Standby"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
