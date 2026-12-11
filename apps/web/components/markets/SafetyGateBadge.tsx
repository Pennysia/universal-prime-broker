"use client";

import { useId, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Markets.module.css";
import { buildSafetyGateChecks } from "./markets-model";
import type { GateCheckStatus, LaunchpadToken, TokenGateGrade } from "./types";

const GRADE_LABEL: Readonly<Record<TokenGateGrade, string>> = {
  pass: "Pass",
  caution: "Caution",
  reject: "Reject",
};

const GRADE_CLASS: Readonly<Record<TokenGateGrade, string>> = {
  pass: "gatePass",
  caution: "gateCaution",
  reject: "gateReject",
};

const CHECK_CLASS: Readonly<Record<GateCheckStatus, string>> = {
  pass: "gateDetailPass",
  caution: "gateDetailCaution",
  reject: "gateDetailReject",
};

export interface SafetyGateBadgeProps {
  readonly token: LaunchpadToken;
  readonly defaultExpanded?: boolean;
}

export function SafetyGateBadge({ token, defaultExpanded = false }: SafetyGateBadgeProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const panelId = useId();
  const checks = buildSafetyGateChecks(token);
  const grade = token.gates.grade;
  const label = GRADE_LABEL[grade];

  return (
    <div className={styles["gateWrap"]}>
      <button
        type="button"
        className={cx(styles["gateTrigger"], styles[GRADE_CLASS[grade]])}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span>{label}</span>
        <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
      </button>

      {expanded ? (
        <div id={panelId} className={styles["gatePanel"]}>
          <ul className={styles["gateList"]}>
            {checks.map((item) => (
              <li key={item.id} className={styles["gateItem"]}>
                <span className={styles["gateLabel"]}>{item.label}</span>
                <span className={cx(styles["gateDetail"], styles[CHECK_CLASS[item.status]])}>
                  {item.detail}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
