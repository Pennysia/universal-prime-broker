"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import Link from "next/link";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import { profileLabel, verdictLabel } from "./decision-log";
import styles from "./Screener.module.css";
import { ScreenerDeepIntel } from "./ScreenerDeepIntel";
import { ScreenerExecutionCheck } from "./ScreenerExecutionCheck";
import type { ExecutionRealityData } from "./screener-execution";

export interface ScreenerRiskDrawerProps {
  readonly mint?: string | null;
  readonly loading: boolean;
  readonly intel: TokenIntelPayload | null;
  readonly evaluation: ScreenerEvaluation;
  readonly tradeHref: string | null;
  readonly fetchFn?: typeof fetch;
  readonly initialExecution?: ExecutionRealityData | null;
}

function alertToneClass(sev: "danger" | "warn" | "info" | "ok"): string {
  if (sev === "danger") return styles["alertDanger"] ?? "";
  if (sev === "warn") return styles["alertWarn"] ?? "";
  if (sev === "ok") return styles["alertOk"] ?? "";
  return "";
}

/** Lazy-loaded Stage 2 Hard Gates, Stage 3 Pennysia Score breakdown, and CoinGecko risk drawer. */
export function ScreenerRiskDrawer({
  mint,
  loading,
  intel,
  evaluation,
  tradeHref,
  fetchFn,
  initialExecution,
}: ScreenerRiskDrawerProps) {
  const bd = evaluation.breakdown;
  const resolvedMint = mint !== undefined ? mint : (intel?.mint ?? null);
  return (
    <div className={styles["drawerInner"]}>
      <div className={styles["drawerTop"]}>
        <div className={styles["drawerStats"]}>
          <strong>
            {evaluation.modelLabel}: {evaluation.score}/100 ({verdictLabel(evaluation.verdict)})
          </strong>
          <span>Profile: {profileLabel(evaluation.assetProfile)}</span>
          <span>Liquidity: {bd.liquidity}/30</span>
          <span>Activity: {bd.activity}/25</span>
          <span>Flow: {bd.flow}/25</span>
          <span>Maturity: {bd.maturity}/20</span>
        </div>
        {tradeHref !== null ? (
          <Link href={tradeHref} className={styles["tradeLink"]}>
            Open full terminal →
          </Link>
        ) : null}
      </div>

      <ScreenerExecutionCheck
        mint={resolvedMint}
        tradeHref={tradeHref}
        {...(fetchFn === undefined ? {} : { fetchFn })}
        {...(initialExecution === undefined ? {} : { initialData: initialExecution })}
      />

      <ul className={styles["gateGrid"]} aria-label="Stage 2 hard-gate checks">
        {evaluation.gates.map((gate) => (
          <li
            key={gate.id}
            className={cx(
              styles["gateCard"],
              gate.passed ? styles["gatePass"] : styles["gateFail"],
            )}
          >
            <strong>
              {gate.passed ? "PASS" : "FAIL"} · {gate.label}
            </strong>
            <span className={styles["subMeta"]}>{gate.reason}</span>
          </li>
        ))}
      </ul>

      {loading ? (
        <span className={styles["subMeta"]}>
          Fetching CoinGecko GT Score &amp; pre-trade risk signals…
        </span>
      ) : intel === null || intel.reason !== null ? (
        <span className={styles["subMeta"]}>
          On-chain risk signals unavailable for this token
          {intel?.reason ? ` (${intel.reason})` : ""}.
        </span>
      ) : (
        <>
          <div className={styles["drawerStats"]}>
            <strong>On-chain risk: {intel.riskLevel.toUpperCase()}</strong>
            <span>
              GT Score: {intel.info?.gtScore != null ? `${intel.info.gtScore.toFixed(0)}/100` : "—"}
            </span>
            <span>
              Mint auth:{" "}
              {intel.info?.mintAuthority === "no"
                ? "Revoked"
                : intel.info?.mintAuthority === "yes"
                  ? "Active"
                  : "—"}
            </span>
            <span>
              Freeze auth:{" "}
              {intel.info?.freezeAuthority === "no"
                ? "Revoked"
                : intel.info?.freezeAuthority === "yes"
                  ? "Active"
                  : "—"}
            </span>
            <span>
              Top 10 share: {intel.top10Pct !== null ? `${intel.top10Pct.toFixed(1)}%` : "—"}
            </span>
          </div>
          {intel.alerts.length > 0 ? (
            <ul className={styles["alertList"]}>
              {intel.alerts.map((a) => (
                <li key={a.code} className={cx(styles["alertItem"], alertToneClass(a.severity))}>
                  <strong>{a.title}</strong>
                  <span className={styles["subMeta"]}>{a.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <ScreenerDeepIntel
            holdersChart={intel.holdersChart ?? null}
            topTraders={intel.topTraders ?? null}
          />
        </>
      )}
    </div>
  );
}
