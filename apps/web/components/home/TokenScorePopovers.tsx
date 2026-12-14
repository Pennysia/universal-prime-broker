"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import type { EnrichedToken } from "../../lib/market/catalog";
import { formatTokenAge, scoreEnrichedToken, tokenAgeHours } from "../../lib/market/token-score";
import styles from "./CellHoverPopover.module.css";

function formatLaunchDate(createdAt: number | null): string {
  if (createdAt === null || !Number.isFinite(createdAt) || createdAt <= 0) return "—";
  return new Date(createdAt).toISOString().slice(0, 10);
}

function bandLabel(ev: ScreenerEvaluation): string {
  if (ev.score >= 70 && !ev.hardGateFailed) return "Strong";
  if (ev.score >= 45 && !ev.hardGateFailed) return "Watch";
  return "High risk";
}

/** Score column hover breakdown: Pennysia 0–100 composite score sub-components. */
export function ScorePopover({ token }: { readonly token: EnrichedToken }) {
  const ev = scoreEnrichedToken(token);
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>Pennysia Score</span>
        <span className={styles["headline"]}>{ev !== null ? `${ev.score} / 100` : "—"}</span>
      </div>
      {ev !== null ? (
        <div className={styles["rows"]}>
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Band</span>
            <span className={styles["statVal"]}>{bandLabel(ev)}</span>
          </div>
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Liquidity</span>
            <span className={styles["statVal"]}>{ev.breakdown.liquidity} / 30</span>
          </div>
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Activity &amp; turnover</span>
            <span className={styles["statVal"]}>{ev.breakdown.activity} / 25</span>
          </div>
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Buy flow &amp; momentum</span>
            <span className={styles["statVal"]}>{ev.breakdown.flow} / 25</span>
          </div>
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Maturity</span>
            <span className={styles["statVal"]}>{ev.breakdown.maturity} / 20</span>
          </div>
        </div>
      ) : null}
      <p className={styles["desc"]}>
        Computed deterministically from observed liquidity, 24h volume, buy flow, and pool maturity.
        Missing inputs never fabricate a score.
      </p>
      <div className={styles["foot"]}>
        <span>Model</span>
        <span>Pennysia (CoinGecko + Jupiter)</span>
      </div>
    </>
  );
}

/** Age column hover breakdown: time since first observed Solana pool launch. */
export function AgePopover({ token }: { readonly token: EnrichedToken }) {
  const created = token.createdAt ?? token.launchpad?.createdAt ?? null;
  const hours = tokenAgeHours(token);
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>Pool Age</span>
        <span className={styles["headline"]}>{formatTokenAge(hours)}</span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>First Solana pool</span>
          <span className={styles["statVal"]}>{formatLaunchDate(created)}</span>
        </div>
      </div>
      <p className={styles["desc"]}>
        Elapsed time since the earliest indexed Solana liquidity pool for this mint.
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>{token.launchpad ? "GeckoTerminal" : "Jupiter Token API v2"}</span>
      </div>
    </>
  );
}
