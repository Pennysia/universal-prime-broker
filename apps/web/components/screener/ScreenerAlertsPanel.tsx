"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import {
  type AlertCondition,
  formatAlertCondition,
  isAlertTriggered,
  type ScreenerAlertRule,
} from "../../lib/market/screener-alerts";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import styles from "./Screener.module.css";

const REVIEWED_SYMBOL_BY_MINT = new Map<string, string>(
  REVIEWED_TOKENS.map((t) => [t.mint, t.symbol]),
);

/** Resolves a valid `/t/<key>` route for both reviewed symbols and unreviewed Solana mints. */
export function alertTradeHref(rule: Pick<ScreenerAlertRule, "mint">): string {
  const key = REVIEWED_SYMBOL_BY_MINT.get(rule.mint) ?? rule.mint;
  return tokenPath(key);
}

export interface AlertDraft {
  readonly mint: string;
  readonly symbol: string;
  readonly condition: AlertCondition;
  readonly targetStr: string;
}

export interface ScreenerAlertsPanelProps {
  readonly rules: readonly ScreenerAlertRule[];
  readonly draft: AlertDraft | null;
  readonly draftError: string | null;
  readonly observedByMint?:
    | ReadonlyMap<
        string,
        { readonly priceUsd: number | null; readonly change24hPct: number | null }
      >
    | undefined;
  readonly onChangeDraft: (next: AlertDraft) => void;
  readonly onSubmitDraft: () => void;
  readonly onCancelDraft: () => void;
  readonly onRemoveRule: (id: string) => void;
}

/** Stage 5 inline alert composer and active localStorage alert strip for `/screener`. */
export function ScreenerAlertsPanel({
  rules,
  draft,
  draftError,
  observedByMint,
  onChangeDraft,
  onSubmitDraft,
  onCancelDraft,
  onRemoveRule,
}: ScreenerAlertsPanelProps) {
  if (draft === null && rules.length === 0) return null;

  return (
    <>
      {draft !== null ? (
        <form
          className={styles["alertComposer"]}
          aria-label="Create price or move alert"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitDraft();
          }}
        >
          <strong>Set alert for {draft.symbol}</strong>
          <select
            className={styles["select"]}
            aria-label="Alert condition"
            value={draft.condition}
            onChange={(e) =>
              onChangeDraft({ ...draft, condition: e.target.value as AlertCondition })
            }
          >
            <option value="price_above">Price above (USD)</option>
            <option value="price_below">Price below (USD)</option>
            <option value="change_24h_abs">24h move ≥ (%)</option>
          </select>
          <input
            type="text"
            inputMode="decimal"
            className={styles["input"]}
            aria-label="Alert target value"
            value={draft.targetStr}
            onChange={(e) => onChangeDraft({ ...draft, targetStr: e.target.value })}
            placeholder="Target value"
          />
          <button type="submit" className={styles["primaryBtn"]}>
            Save alert
          </button>
          <button type="button" className={styles["ghostBtn"]} onClick={onCancelDraft}>
            Cancel
          </button>
          {draftError !== null ? <span className={styles["errInline"]}>{draftError}</span> : null}
        </form>
      ) : null}

      {rules.length > 0 ? (
        <section className={styles["activeAlertsBar"]} aria-label="Stage 5 active alerts">
          <span className={styles["activeAlertsTitle"]}>Active alerts ({rules.length}):</span>
          <ul className={styles["activeAlertsList"]}>
            {rules.map((rule) => {
              const triggered = isAlertTriggered(rule, observedByMint?.get(rule.mint) ?? null);
              return (
                <li
                  key={rule.id}
                  className={cx(styles["activeAlertChip"], triggered && styles["activeAlertHot"])}
                >
                  <Link href={alertTradeHref(rule)} className={styles["alertChipLink"]}>
                    {rule.symbol} · {formatAlertCondition(rule)}
                    {triggered ? " · Triggered" : ""}
                  </Link>
                  <button
                    type="button"
                    className={styles["alertRemoveBtn"]}
                    aria-label={`Remove ${rule.symbol} alert`}
                    onClick={() => onRemoveRule(rule.id)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
