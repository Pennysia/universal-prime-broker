"use client";

import type { CentiBps } from "@upb/core/model/amount";
import { useEffect, useMemo, useState } from "react";
import {
  evaluateLiveOrderAlerts,
  fetchTokenIntelCached,
  type IntelSeverity,
  severityRank,
  type TokenIntelAlert,
  type TokenIntelPayload,
} from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import styles from "./PreTradeAlertsStrip.module.css";
import { buildLpDrainAlert, fetchTokenLpCached, type TokenLpPayload } from "./TokenLpRadarClient";

export interface PreTradeAlertsStripProps {
  readonly mint: string;
  readonly symbol: string;
  readonly orderUsd: number | null;
  readonly slippageBps: number;
  readonly change24hPct: number | null;
  readonly isPerp: boolean;
  readonly leverage: number;
  readonly vsMarketCentiBps: CentiBps | null;
  readonly initialIntel?: TokenIntelPayload | null;
  readonly initialLp?: TokenLpPayload | null;
}

function dotClass(sev: IntelSeverity): string {
  if (sev === "danger") return styles["dotDanger"] ?? "";
  if (sev === "warn") return styles["dotWarn"] ?? "";
  if (sev === "ok") return styles["dotOk"] ?? "";
  return "";
}

/**
 * Compact Before-Trade & During-Trade CoinGecko Intelligence Strip inside BuyBox.
 * Combines cached onchain GT Score / authority / whale / liquidity alerts with live order checks.
 */
export function PreTradeAlertsStrip({
  mint,
  symbol,
  orderUsd,
  slippageBps,
  change24hPct,
  isPerp,
  leverage,
  vsMarketCentiBps,
  initialIntel,
  initialLp,
}: PreTradeAlertsStripProps) {
  const [intel, setIntel] = useState<TokenIntelPayload | null>(initialIntel ?? null);
  const [lp, setLp] = useState<TokenLpPayload | null>(initialLp ?? null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (initialIntel !== undefined) {
      setIntel(initialIntel);
      return;
    }
    let active = true;
    void fetchTokenIntelCached(mint).then((payload) => {
      if (active) setIntel(payload);
    });
    return () => {
      active = false;
    };
  }, [mint, initialIntel]);

  useEffect(() => {
    if (initialLp !== undefined) {
      setLp(initialLp);
      return;
    }
    let active = true;
    void fetchTokenLpCached(mint).then((payload) => {
      if (active) setLp(payload);
    });
    return () => {
      active = false;
    };
  }, [mint, initialLp]);

  const combined = useMemo<readonly TokenIntelAlert[]>(() => {
    const base = intel?.reason === null ? (intel.alerts ?? []) : [];
    const live = evaluateLiveOrderAlerts({
      intel,
      orderUsd,
      slippageBps,
      change24hPct,
      isPerp,
      leverage,
      vsMarketCentiBps,
    });
    const lpDrain = buildLpDrainAlert(lp, lp?.observedAt ?? undefined);
    const all = lpDrain !== null ? [lpDrain, ...live, ...base] : [...live, ...base];
    return all.sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
  }, [intel, lp, orderUsd, slippageBps, change24hPct, isPerp, leverage, vsMarketCentiBps]);

  const gtScore = intel?.info?.gtScore ?? null;
  if (combined.length === 0 && gtScore === null) return null;

  const top = combined[0];
  const warnCount = combined.filter((a) => a.severity === "danger" || a.severity === "warn").length;
  const worst: IntelSeverity = top?.severity ?? "ok";
  const stripTone =
    worst === "danger"
      ? styles["stripDanger"]
      : worst === "warn"
        ? styles["stripWarn"]
        : styles["stripOk"];

  const headline =
    warnCount > 0 && top !== undefined
      ? `${warnCount} trade ${warnCount === 1 ? "alert" : "alerts"} · ${top.title}`
      : top !== undefined
        ? top.title
        : `${symbol} pre-trade checks ready`;

  return (
    <section
      className={cx(styles["strip"], stripTone)}
      aria-label={`${symbol} pre-trade and live order alerts`}
    >
      <button
        type="button"
        className={styles["summary"]}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles["summaryLeft"]}>
          <span className={cx(styles["dot"], dotClass(worst))} aria-hidden="true" />
          <span className={styles["summaryTitle"]}>{headline}</span>
        </span>
        <span className={styles["badges"]}>
          {gtScore !== null ? (
            <span className={styles["gtPill"]}>GT {gtScore.toFixed(0)}</span>
          ) : null}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cx(styles["chev"], open && styles["chevOpen"])}
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {open ? (
        <div className={styles["body"]}>
          <ul className={styles["list"]}>
            {combined.map((alert) => (
              <li key={alert.code} className={styles["item"]}>
                <span className={styles["itemTitle"]}>
                  <span
                    className={cx(styles["dot"], dotClass(alert.severity))}
                    aria-hidden="true"
                  />
                  <span>{alert.title}</span>
                </span>
                <span className={styles["itemDetail"]}>{alert.detail}</span>
              </li>
            ))}
          </ul>
          <p className={styles["credit"]}>
            Pre-trade risk &amp; GT Score data provided by CoinGecko.
          </p>
        </div>
      ) : null}
    </section>
  );
}
