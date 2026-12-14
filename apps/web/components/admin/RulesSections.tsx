"use client";

import {
  ADMIN_MAX_BANNER_LENGTH,
  type AdminPolicyField,
  type AdminPolicyRules,
} from "@upb/core/contract/admin";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { ModifiedBadge, TextField, ToggleRow } from "./RuleFields";
import type { RulesDraft, RulesFieldErrors } from "./rules-form";

export type UpdateDraftFn = <K extends keyof RulesDraft>(key: K, value: RulesDraft[K]) => void;

export interface RulesSectionSharedProps {
  readonly draft: RulesDraft;
  readonly defaults: AdminPolicyRules;
  readonly overrides: ReadonlySet<AdminPolicyField>;
  readonly errors: RulesFieldErrors;
  readonly update: UpdateDraftFn;
}

/** Spot Execution & Fees + Risk & Notional Caps sections for RulesPanel. */
export function SpotAndRiskSections({
  draft,
  defaults,
  overrides,
  errors,
  update,
}: RulesSectionSharedProps) {
  return (
    <>
      <section className={styles["surfaceCard"]} aria-labelledby="rules-spot-heading">
        <div className={styles["cardHeader"]}>
          <h2 id="rules-spot-heading">Spot Execution &amp; Fees</h2>
          <span className={styles["metaTag"]}>Cap ≤ 1.00%</span>
        </div>
        <div className={styles["fieldGrid"]}>
          <TextField
            id="rule-fee"
            field="maxProtocolFeeBps"
            label="Max Protocol Fee (%)"
            value={draft.maxProtocolFeePct}
            placeholder="0.00 – 1.00"
            error={errors.maxProtocolFeeBps}
            overrides={overrides}
            defaults={defaults}
            onChange={(v) => update("maxProtocolFeePct", v)}
          />
          <TextField
            id="rule-slippage"
            field="maxSlippageBps"
            label="Max Slippage (%)"
            value={draft.maxSlippagePct}
            placeholder="0.01 – 10.00"
            error={errors.maxSlippageBps}
            overrides={overrides}
            defaults={defaults}
            onChange={(v) => update("maxSlippagePct", v)}
          />
          <ToggleRow
            field="verifiedTokensOnlyDefault"
            label="Verified Tokens Only Default"
            checked={draft.verifiedTokensOnlyDefault}
            overrides={overrides}
            defaults={defaults}
            fullWidth
            onChange={(next) => update("verifiedTokensOnlyDefault", next)}
          />
        </div>
      </section>

      <section className={styles["surfaceCard"]} aria-labelledby="rules-risk-heading">
        <div className={styles["cardHeader"]}>
          <h2 id="rules-risk-heading">Risk &amp; Notional Caps</h2>
          <span className={styles["metaTag"]}>Blank = uncapped</span>
        </div>
        <div className={styles["fieldGrid"]}>
          <TextField
            id="rule-max-order"
            field="maxOrderUsd"
            label="Max Single Order (USD)"
            value={draft.maxOrderUsd}
            placeholder="Uncapped"
            error={errors.maxOrderUsd}
            overrides={overrides}
            defaults={defaults}
            onChange={(v) => update("maxOrderUsd", v)}
          />
          <TextField
            id="rule-daily-cap"
            field="walletDailyUsd"
            label="Wallet 24h Cap (USD)"
            value={draft.walletDailyUsd}
            placeholder="Uncapped"
            error={errors.walletDailyUsd}
            overrides={overrides}
            defaults={defaults}
            onChange={(v) => update("walletDailyUsd", v)}
          />
        </div>
      </section>
    </>
  );
}

/** Gasless & Sponsorship + App Controls sections for RulesPanel. */
export function GaslessAndAppSections({
  draft,
  defaults,
  overrides,
  errors,
  update,
}: RulesSectionSharedProps) {
  return (
    <>
      <section className={styles["surfaceCard"]} aria-labelledby="rules-gasless-heading">
        <div className={styles["cardHeader"]}>
          <h2 id="rules-gasless-heading">Gasless &amp; Sponsorship</h2>
        </div>
        <ToggleRow
          field="gaslessEnabled"
          label="Gasless Enabled"
          checked={draft.gaslessEnabled}
          overrides={overrides}
          defaults={defaults}
          onChange={(next) => update("gaslessEnabled", next)}
        />
        <ToggleRow
          field="privySponsorEnabled"
          label="Privy Sponsor Enabled"
          checked={draft.privySponsorEnabled}
          overrides={overrides}
          defaults={defaults}
          onChange={(next) => update("privySponsorEnabled", next)}
        />
        <div className={styles["fieldGrid"]}>
          {(
            [
              ["koraMaxLamports", "Kora Max Tx (lamports)"],
              ["koraDailyLamports", "Kora Daily (lamports)"],
              ["koraPerWalletDailyLamports", "Kora Per-Wallet (lamports)"],
            ] as const
          ).map(([field, label]) => (
            <TextField
              key={field}
              id={`rule-${field}`}
              field={field}
              label={label}
              value={draft[field]}
              placeholder="Unset"
              inputMode="numeric"
              mono
              error={errors[field]}
              overrides={overrides}
              defaults={defaults}
              onChange={(v) => update(field, v)}
            />
          ))}
        </div>
      </section>

      <section
        className={cx(styles["surfaceCard"], styles["fieldFull"])}
        aria-labelledby="rules-app-heading"
      >
        <div className={styles["cardHeader"]}>
          <h2 id="rules-app-heading">App Controls</h2>
          <div className={styles["fieldLabelRow"]}>
            <ModifiedBadge field="maintenanceBanner" overrides={overrides} defaults={defaults} />
            <span className={styles["metaTag"]}>
              {draft.maintenanceBanner.trim().length} / {ADMIN_MAX_BANNER_LENGTH}
            </span>
          </div>
        </div>
        <div className={styles["fieldGroup"]}>
          <label htmlFor="rule-banner" className={styles["fieldLabel"]}>
            Maintenance Banner
          </label>
          <textarea
            id="rule-banner"
            value={draft.maintenanceBanner}
            onChange={(e) => update("maintenanceBanner", e.target.value)}
            placeholder="Blank clears banner"
            className={cx(styles["textarea"], errors.maintenanceBanner && styles["inputError"])}
          />
          {errors.maintenanceBanner ? (
            <p className={styles["fieldErr"]}>{errors.maintenanceBanner}</p>
          ) : null}
        </div>
      </section>
    </>
  );
}
