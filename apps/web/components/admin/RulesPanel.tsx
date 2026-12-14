"use client";

import {
  type AdminPatch,
  type AdminPolicyField,
  type AdminPolicyRules,
  DEFAULT_PERPS_ALLOWED_VENUES,
} from "@upb/core/contract/admin";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";
import { AdminSwitch } from "./AdminSwitch";
import { ModifiedBadge } from "./RuleFields";
import { GaslessAndAppSections, SpotAndRiskSections } from "./RulesSections";
import { type RulesDraft, rulesToDraft, validateAndDiffRules } from "./rules-form";

export interface RulesPanelProps {
  readonly rules: AdminPolicyRules;
  readonly defaults: AdminPolicyRules;
  readonly overrides: readonly AdminPolicyField[];
  readonly perpsVenueIds: readonly string[];
  readonly saving: boolean;
  readonly serverError: string | null;
  readonly onSave: (patch: AdminPatch) => Promise<void>;
}

/**
 * Organized runtime policy editor with dirty-state tracking, per-field Modified override badges
 * against .env defaults, instant fail-closed client+server validation, and Save/Discard controls.
 */
export function RulesPanel({
  rules,
  defaults,
  overrides,
  perpsVenueIds,
  saving,
  serverError,
  onSave,
}: RulesPanelProps) {
  const [draft, setDraft] = useState<RulesDraft>(() => rulesToDraft(rules));
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setDraft(rulesToDraft(rules));
    setSubmitted(false);
  }, [rules]);

  const overrideSet = useMemo(() => new Set<AdminPolicyField>(overrides), [overrides]);
  const venueOptions = useMemo(() => {
    const merged = new Set<string>([
      ...DEFAULT_PERPS_ALLOWED_VENUES,
      ...perpsVenueIds,
      ...rules.perpsAllowedVenues,
    ]);
    return [...merged];
  }, [perpsVenueIds, rules.perpsAllowedVenues]);

  const { errors, patch, dirtyFields } = useMemo(
    () => validateAndDiffRules(draft, rules),
    [draft, rules],
  );
  const errorCount = Object.keys(errors).length;
  const isDirty = dirtyFields.length > 0 || errorCount > 0;

  const update = <K extends keyof RulesDraft>(key: K, value: RulesDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const toggleVenue = (venue: string) => {
    setDraft((prev) => {
      const exists = prev.perpsAllowedVenues.includes(venue);
      return {
        ...prev,
        perpsAllowedVenues: exists
          ? prev.perpsAllowedVenues.filter((v) => v !== venue)
          : [...prev.perpsAllowedVenues, venue],
      };
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    if (errorCount > 0 || dirtyFields.length === 0 || saving) return;
    await onSave(patch);
  };

  const handleDiscard = () => {
    setDraft(rulesToDraft(rules));
    setSubmitted(false);
  };

  return (
    <form className={styles["panel"]} onSubmit={handleSubmit} noValidate>
      {serverError !== null ? (
        <div className={cx(styles["alert"], styles["alertError"])} role="alert">
          <span className={styles["alertTitle"]}>Server rejected policy update</span>
          <p className={styles["alertBody"]}>{serverError}</p>
        </div>
      ) : null}

      <div className={styles["rulesGrid"]}>
        <SpotAndRiskSections
          draft={draft}
          defaults={defaults}
          overrides={overrideSet}
          errors={errors}
          update={update}
        />

        <section className={styles["surfaceCard"]} aria-labelledby="rules-perps-heading">
          <div className={styles["cardHeader"]}>
            <div>
              <h2 id="rules-perps-heading">Perps Controls</h2>
              <p className={styles["cardSub"]}>Live guardrails applied to perpetuals routing.</p>
            </div>
          </div>
          <div className={styles["toggleRow"]}>
            <div className={styles["toggleCopy"]}>
              <div className={styles["fieldLabelRow"]}>
                <span className={styles["fieldLabel"]}>Perps Enabled</span>
                <ModifiedBadge field="perpsEnabled" overrides={overrideSet} defaults={defaults} />
              </div>
              <p className={styles["fieldHint"]}>Master switch for perpetuals execution.</p>
            </div>
            <AdminSwitch
              checked={draft.perpsEnabled}
              label="Perps Enabled"
              onChange={(next) => update("perpsEnabled", next)}
            />
          </div>
          <div className={styles["fieldGrid"]}>
            <div className={styles["fieldGroup"]}>
              <div className={styles["fieldLabelRow"]}>
                <label htmlFor="rule-perps-lev" className={styles["fieldLabel"]}>
                  Max Leverage (1x–100x)
                </label>
                <ModifiedBadge
                  field="perpsMaxLeverage"
                  overrides={overrideSet}
                  defaults={defaults}
                />
              </div>
              <input
                id="rule-perps-lev"
                type="text"
                inputMode="decimal"
                placeholder="Uncapped"
                value={draft.perpsMaxLeverage}
                onChange={(e) => update("perpsMaxLeverage", e.target.value)}
                className={cx(
                  styles["input"],
                  styles["inputNum"],
                  errors.perpsMaxLeverage && styles["inputError"],
                )}
              />
              {errors.perpsMaxLeverage ? (
                <p className={styles["fieldErr"]}>{errors.perpsMaxLeverage}</p>
              ) : null}
            </div>

            <div className={styles["fieldGroup"]}>
              <div className={styles["fieldLabelRow"]}>
                <label htmlFor="rule-perps-notional" className={styles["fieldLabel"]}>
                  Max Notional (USD)
                </label>
                <ModifiedBadge
                  field="perpsMaxNotionalUsd"
                  overrides={overrideSet}
                  defaults={defaults}
                />
              </div>
              <input
                id="rule-perps-notional"
                type="text"
                inputMode="decimal"
                placeholder="Uncapped"
                value={draft.perpsMaxNotionalUsd}
                onChange={(e) => update("perpsMaxNotionalUsd", e.target.value)}
                className={cx(
                  styles["input"],
                  styles["inputNum"],
                  errors.perpsMaxNotionalUsd && styles["inputError"],
                )}
              />
              {errors.perpsMaxNotionalUsd ? (
                <p className={styles["fieldErr"]}>{errors.perpsMaxNotionalUsd}</p>
              ) : null}
            </div>
          </div>

          <div className={styles["fieldGroup"]}>
            <div className={styles["fieldLabelRow"]}>
              <span className={styles["fieldLabel"]}>Allowed Perps Venues</span>
              <ModifiedBadge
                field="perpsAllowedVenues"
                overrides={overrideSet}
                defaults={defaults}
              />
            </div>
            <fieldset className={styles["venueChips"]} aria-label="Allowed perps venues">
              {venueOptions.map((venue) => {
                const enabled = draft.perpsAllowedVenues.includes(venue);
                return (
                  <button
                    key={venue}
                    type="button"
                    aria-pressed={enabled}
                    onClick={() => toggleVenue(venue)}
                    className={cx(styles["venueChip"], enabled && styles["venueChipActive"])}
                  >
                    <span>{venue}</span>
                  </button>
                );
              })}
            </fieldset>
          </div>
        </section>

        <GaslessAndAppSections
          draft={draft}
          defaults={defaults}
          overrides={overrideSet}
          errors={errors}
          update={update}
        />
      </div>

      {isDirty || submitted ? (
        <section className={styles["saveBar"]} aria-label="Unsaved policy changes">
          <span className={styles["saveBarText"]}>
            {errorCount > 0
              ? `Fix ${errorCount} validation ${errorCount === 1 ? "error" : "errors"} before saving.`
              : `${dirtyFields.length} unsaved ${dirtyFields.length === 1 ? "change" : "changes"} ready to apply live.`}
          </span>
          <div className={styles["saveBarActions"]}>
            <button
              type="button"
              className={styles["btn"]}
              disabled={saving}
              onClick={handleDiscard}
            >
              Discard
            </button>
            <button
              type="submit"
              disabled={saving || errorCount > 0 || dirtyFields.length === 0}
              className={cx(styles["btn"], styles["btnPrimarySm"])}
            >
              {saving ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </section>
      ) : null}
    </form>
  );
}
