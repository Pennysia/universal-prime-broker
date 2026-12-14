"use client";

import type { AdminPolicyField, AdminPolicyRules } from "@upb/core/contract/admin";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { AdminSwitch } from "./AdminSwitch";
import { formatRuleValue } from "./rules-form";

export function ModifiedBadge({
  field,
  overrides,
  defaults,
}: {
  readonly field: AdminPolicyField;
  readonly overrides: ReadonlySet<AdminPolicyField>;
  readonly defaults: AdminPolicyRules;
}) {
  if (!overrides.has(field)) return null;
  return (
    <span
      className={cx(styles["pill"], styles["pillWarn"])}
      title={`Env default: ${formatRuleValue(field, defaults)}`}
    >
      Modified · env: {formatRuleValue(field, defaults)}
    </span>
  );
}

export function ToggleRow({
  field,
  label,
  hint,
  checked,
  overrides,
  defaults,
  fullWidth = false,
  onChange,
}: {
  readonly field: AdminPolicyField;
  readonly label: string;
  readonly hint?: string;
  readonly checked: boolean;
  readonly overrides: ReadonlySet<AdminPolicyField>;
  readonly defaults: AdminPolicyRules;
  readonly fullWidth?: boolean;
  readonly onChange: (next: boolean) => void;
}) {
  return (
    <div className={cx(styles["toggleRow"], fullWidth && styles["fieldFull"])}>
      <div className={styles["toggleCopy"]}>
        <div className={styles["fieldLabelRow"]}>
          <span className={styles["fieldLabel"]}>{label}</span>
          <ModifiedBadge field={field} overrides={overrides} defaults={defaults} />
        </div>
        {hint !== undefined ? <p className={styles["fieldHint"]}>{hint}</p> : null}
      </div>
      <AdminSwitch checked={checked} label={label} onChange={onChange} />
    </div>
  );
}

export function TextField({
  id,
  field,
  label,
  value,
  placeholder,
  hint,
  error,
  inputMode = "decimal",
  mono = false,
  overrides,
  defaults,
  onChange,
}: {
  readonly id: string;
  readonly field: AdminPolicyField;
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly hint?: string;
  readonly error: string | undefined;
  readonly inputMode?: "decimal" | "numeric";
  readonly mono?: boolean;
  readonly overrides: ReadonlySet<AdminPolicyField>;
  readonly defaults: AdminPolicyRules;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className={styles["fieldGroup"]}>
      <div className={styles["fieldLabelRow"]}>
        <label htmlFor={id} className={styles["fieldLabel"]}>
          {label}
        </label>
        <ModifiedBadge field={field} overrides={overrides} defaults={defaults} />
      </div>
      <input
        id={id}
        type="text"
        inputMode={inputMode}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cx(
          styles["input"],
          mono ? styles["inputMono"] : styles["inputNum"],
          error && styles["inputError"],
        )}
      />
      {error ? (
        <p className={styles["fieldErr"]}>{error}</p>
      ) : hint !== undefined ? (
        <p className={styles["fieldHint"]}>{hint}</p>
      ) : null}
    </div>
  );
}
