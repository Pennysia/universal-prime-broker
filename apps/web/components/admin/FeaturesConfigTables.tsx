"use client";

import type { AdminPolicyRules } from "@upb/core/contract/admin";
import type { AdminConfigSpec } from "@upb/core/contract/config-registry";
import type { UserConfigSpec } from "@upb/core/contract/user-config-registry";
import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";

export function formatAdminRuleValue(rules: AdminPolicyRules, key: string): string {
  const val = (rules as unknown as Record<string, unknown>)[key];
  if (val === undefined) return "Env / Boot";
  if (val === null) return "Unset";
  if (typeof val === "boolean") return val ? "Enabled" : "Off";
  if (Array.isArray(val)) return val.length === 0 ? "None" : `${val.length} items`;
  if (key.endsWith("Bps") && typeof val === "number") {
    return `${(val / 100).toFixed(2)}% (${val} bps)`;
  }
  if (key.endsWith("Usd") && typeof val === "number") return `$${val.toLocaleString()}`;
  if (key === "perpsMaxLeverage" && typeof val === "number") return `${val}x`;
  return String(val);
}

export function UserSettingsTable({
  specs,
  query,
}: {
  readonly specs: readonly UserConfigSpec[];
  readonly query: string;
}) {
  return (
    <div className={styles["tableWrap"]}>
      <table className={styles["table"]}>
        <thead>
          <tr>
            <th scope="col">User Setting</th>
            <th scope="col">Surface</th>
            <th scope="col">Allowed Values</th>
            <th scope="col">Default</th>
            <th scope="col">Persistence</th>
            <th scope="col" className={styles["alignRight"]}>
              Admin Cap
            </th>
          </tr>
        </thead>
        <tbody>
          {specs.length === 0 ? (
            <tr>
              <td colSpan={6} className={styles["emptyState"]}>
                No user settings matching &ldquo;{query}&rdquo;.
              </td>
            </tr>
          ) : (
            specs.map((spec) => (
              <tr key={spec.id}>
                <td>
                  <div className={styles["nameStack"]}>
                    <span className={styles["itemName"]}>{spec.name}</span>
                    <span className={styles["itemId"]}>{spec.id}</span>
                  </div>
                </td>
                <td>{spec.surface}</td>
                <td>{spec.values}</td>
                <td>{spec.defaultValue}</td>
                <td>
                  <span className={cx(styles["pill"], styles["pillNeutral"])}>
                    {spec.persistence}
                  </span>
                </td>
                <td className={styles["alignRight"]}>
                  {spec.adminCap !== null ? (
                    <code className={styles["envChip"]}>{spec.adminCap}</code>
                  ) : (
                    <span className={styles["itemId"]}>—</span>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function AdminControlsTable({
  specs,
  rules,
  overrideSet,
  query,
}: {
  readonly specs: readonly AdminConfigSpec[];
  readonly rules: AdminPolicyRules;
  readonly overrideSet: ReadonlySet<string>;
  readonly query: string;
}) {
  return (
    <div className={styles["tableWrap"]}>
      <table className={styles["table"]}>
        <thead>
          <tr>
            <th scope="col">Admin Control</th>
            <th scope="col">Scope</th>
            <th scope="col">Default</th>
            <th scope="col">Current Value</th>
            <th scope="col" className={styles["alignRight"]}>
              Action
            </th>
          </tr>
        </thead>
        <tbody>
          {specs.length === 0 ? (
            <tr>
              <td colSpan={5} className={styles["emptyState"]}>
                No admin controls matching &ldquo;{query}&rdquo;.
              </td>
            </tr>
          ) : (
            specs.map((spec) => {
              const modified = overrideSet.has(spec.key);
              return (
                <tr key={spec.key}>
                  <td>
                    <div className={styles["nameStack"]}>
                      <span className={styles["itemName"]}>
                        {spec.label}{" "}
                        {modified ? (
                          <span className={cx(styles["pill"], styles["pillWarn"])}>Modified</span>
                        ) : null}
                      </span>
                      <span className={styles["itemId"]}>
                        <code>{spec.key}</code> · {spec.summary}
                      </span>
                    </div>
                  </td>
                  <td>
                    <span
                      className={cx(
                        styles["pill"],
                        spec.scope === "runtime" ? styles["pillUp"] : styles["pillNeutral"],
                      )}
                    >
                      {spec.scope === "runtime" ? "Live Runtime" : "Env / Boot"}
                    </span>
                  </td>
                  <td>{spec.defaultValue}</td>
                  <td>
                    <code className={styles["envChip"]}>
                      {spec.scope === "runtime"
                        ? formatAdminRuleValue(rules, spec.key)
                        : "Boot config"}
                    </code>
                  </td>
                  <td className={styles["alignRight"]}>
                    {spec.scope === "runtime" ? (
                      <Link href="/admin/rules" className={styles["envChip"]}>
                        Edit in Rules →
                      </Link>
                    ) : (
                      <span className={styles["itemId"]}>.env</span>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
