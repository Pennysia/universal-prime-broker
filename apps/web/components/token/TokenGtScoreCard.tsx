"use client";

import { useEffect, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import {
  fetchTokenIntelCached,
  type IntelRiskLevel,
  type TokenIntelPayload,
} from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import { TokenHoldersCard } from "./depth/TokenHoldersCard";
import styles from "./TokenGtScoreCard.module.css";

export interface TokenGtScoreCardProps {
  readonly mint: string;
  readonly symbol: string;
  readonly initialIntel?: TokenIntelPayload | null;
}

function riskBadgeClass(level: IntelRiskLevel): string {
  if (level === "low") return styles["riskLow"] ?? "";
  if (level === "moderate" || level === "elevated") return styles["riskMod"] ?? "";
  if (level === "high") return styles["riskHigh"] ?? "";
  return styles["riskUnknown"] ?? "";
}

function scoreFill(score: number): string {
  if (score >= 75) return "var(--positive)";
  if (score >= 50) return "var(--warn)";
  return "var(--negative)";
}

function authorityLabel(flag: "yes" | "no" | null): { text: string; cls: string } {
  if (flag === "no") return { text: "Revoked ✓", cls: styles["okText"] ?? "" };
  if (flag === "yes") return { text: "Active ⚠", cls: styles["dangerText"] ?? "" };
  return { text: "—", cls: "" };
}

/** CoinGecko Onchain GT Score (5 pillars), authority checks, and pre-trade advisory audit card. */
export function TokenGtScoreCard({ mint, symbol, initialIntel }: TokenGtScoreCardProps) {
  const [intel, setIntel] = useState<TokenIntelPayload | null>(initialIntel ?? null);
  const [loading, setLoading] = useState(initialIntel === undefined);

  useEffect(() => {
    if (initialIntel !== undefined) {
      setIntel(initialIntel);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void fetchTokenIntelCached(mint).then((payload) => {
      if (!active) return;
      setIntel(payload);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [mint, initialIntel]);

  const info = intel?.info ?? null;
  const details = info?.gtScoreDetails ?? null;
  const pillars = [
    { label: "Pool health", value: details?.pool ?? null },
    { label: "Transactions", value: details?.transaction ?? null },
    { label: "Creation age", value: details?.creation ?? null },
    { label: "Token info", value: details?.info ?? null },
    { label: "Holders", value: details?.holders ?? null },
  ];
  const mintAuth = authorityLabel(info?.mintAuthority ?? null);
  const freezeAuth = authorityLabel(info?.freezeAuthority ?? null);

  return (
    <section className={styles["card"]} aria-labelledby="pd-gt-score-title" aria-busy={loading}>
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h3 id="pd-gt-score-title" className={styles["title"]}>
            On-chain risk &amp; GT Score
          </h3>
          <span className={styles["proTag"]}>CoinGecko Onchain</span>
        </div>
        {intel !== null ? (
          <span className={cx(styles["riskBadge"], riskBadgeClass(intel.riskLevel))}>
            Risk: {intel.riskLevel}
          </span>
        ) : null}
      </div>

      {loading ? (
        <p className={styles["empty"]} role="status">
          Loading {symbol} on-chain security &amp; GT Score breakdown…
        </p>
      ) : intel === null || intel.reason !== null ? (
        <p className={styles["empty"]} role="status">
          On-chain GT Score &amp; risk intelligence unavailable for {symbol}
          {intel?.reason ? ` (${intel.reason})` : ""}.
        </p>
      ) : (
        <>
          <div className={styles["scoreRow"]}>
            <div className={styles["scoreHero"]}>
              <span className={styles["scoreNum"]}>
                {info?.gtScore != null ? info.gtScore.toFixed(0) : "—"}
              </span>
              <span className={styles["scoreSub"]}>GT Score / 100</span>
            </div>

            <div className={styles["pillars"]}>
              {pillars.map((p) => {
                const v = p.value;
                return (
                  <div key={p.label} className={styles["pillarRow"]}>
                    <span className={styles["pillarLabel"]}>{p.label}</span>
                    <svg
                      viewBox="0 0 100 7"
                      preserveAspectRatio="none"
                      className={styles["barSvg"]}
                      aria-hidden="true"
                    >
                      <rect x={0} y={0} width={100} height={7} fill="var(--surface-raised)" />
                      {v !== null && v > 0 ? (
                        <rect
                          x={0}
                          y={0}
                          width={Math.max(3, Math.min(100, v))}
                          height={7}
                          fill={scoreFill(v)}
                        />
                      ) : null}
                    </svg>
                    <span className={styles["pillarVal"]}>{v !== null ? v.toFixed(0) : "—"}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <dl className={styles["authGrid"]}>
            <div className={styles["authCell"]}>
              <dt>Mint authority</dt>
              <dd className={mintAuth.cls}>{mintAuth.text}</dd>
            </div>
            <div className={styles["authCell"]}>
              <dt>Freeze authority</dt>
              <dd className={freezeAuth.cls}>{freezeAuth.text}</dd>
            </div>
            <div className={styles["authCell"]}>
              <dt>Top 10 share</dt>
              <dd>{intel.top10Pct !== null ? `${intel.top10Pct.toFixed(1)}%` : "—"}</dd>
            </div>
            <div className={styles["authCell"]}>
              <dt>Deepest pool reserve</dt>
              <dd>{formatCompact(intel.topPoolReserveUsd)}</dd>
            </div>
            <div className={styles["authCell"]}>
              <dt>Tracked holders</dt>
              <dd>
                {info?.holdersCount != null ? info.holdersCount.toLocaleString("en-US") : "—"}
              </dd>
            </div>
          </dl>

          {intel.alerts.length > 0 ? (
            <ul className={styles["alerts"]} aria-label="Pre-trade risk advisories">
              {intel.alerts.map((alert) => (
                <li key={alert.code} className={styles["alertRow"]}>
                  <span
                    className={cx(
                      styles["alertTitle"],
                      alert.severity === "danger" && styles["dangerText"],
                      alert.severity === "warn" && styles["warnText"],
                      alert.severity === "ok" && styles["okText"],
                    )}
                  >
                    {alert.title}
                  </span>
                  <span className={styles["alertDetail"]}>{alert.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}

      <p className={styles["credit"]}>On-chain token intelligence provided by CoinGecko.</p>
    </section>
  );
}

/** Combined CoinGecko GT Score + on-chain top holders stack for the token Safety tab. */
export function TokenSafetyStack({
  mint,
  symbol,
}: {
  readonly mint: string;
  readonly symbol: string;
}) {
  return (
    <>
      <TokenGtScoreCard mint={mint} symbol={symbol} />
      <TokenHoldersCard mint={mint} symbol={symbol} />
    </>
  );
}
