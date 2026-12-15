"use client";

/**
 * Upgraded safety-gate, live `$100` executable quote, 5-pillar GT Score, and early top-traders
 * research drawer for newly discovered Solana launchpad pools.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatCompact, formatCompactCount } from "../../lib/market/catalog";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { poolUrl, shortAddress, tokenUrl } from "../../lib/ui/links";
import { buildSafetyGateChecks, formatDecimalUsd, formatTop10Pct } from "../markets/markets-model";
import type { GateCheckStatus, LaunchpadToken, TokenGateGrade } from "../markets/types";
import { formatDexName, formatLaunchpadAge, launchpadGateCounts } from "../pages/explore-launchpad";
import { ExternalLink } from "../ui/ExternalLink";
import { TokenLogo } from "../ui/TokenLogo";
import { LaunchpadIntelSection } from "./LaunchpadIntelSection";
import styles from "./LaunchpadResearchDrawer.module.css";
import type { ExecutableQuoteProbe } from "./launchpad-types";

const GRADE_LABEL: Readonly<Record<TokenGateGrade, string>> = {
  pass: "Passed safety gates",
  caution: "Caution",
  reject: "Failed safety gates",
};

const GRADE_STYLE: Readonly<Record<TokenGateGrade, string>> = {
  pass: "tonePass",
  caution: "toneCaution",
  reject: "toneReject",
};

const CHECK_STYLE: Readonly<Record<GateCheckStatus, string>> = {
  pass: "tonePass",
  caution: "toneCaution",
  reject: "toneReject",
};

const PROGRAM_LABEL: Readonly<Record<"spl-token" | "token-2022" | "unknown", string>> = {
  "spl-token": "SPL Token",
  "token-2022": "Token-2022",
  unknown: "Program unknown",
};

export interface LaunchpadResearchDrawerProps {
  readonly token: LaunchpadToken | null;
  readonly onClose: () => void;
  readonly initialProbe?: ExecutableQuoteProbe | null;
  readonly initialIntel?: TokenIntelPayload | null;
}

export function LaunchpadResearchDrawer({
  token,
  onClose,
  initialProbe,
  initialIntel,
}: LaunchpadResearchDrawerProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (token === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [token, onClose]);

  if (token === null) return null;

  const checks = buildSafetyGateChecks(token);
  const counts = launchpadGateCounts(token);
  const grade = token.gates.grade;
  const age = formatLaunchpadAge(token.createdAt, token.observedAt);
  const solscanHref = tokenUrl(token.mint);
  const gtHref = poolUrl(token.poolAddress);

  const copyMint = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(token.mint).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div
      className={styles["backdrop"]}
      role="dialog"
      aria-modal="true"
      aria-label={`Safety research for ${token.symbol}`}
    >
      <button
        type="button"
        className={styles["scrim"]}
        aria-label="Close safety research"
        onClick={onClose}
      />
      <div className={styles["panel"]}>
        <div className={styles["head"]}>
          <div className={styles["identity"]}>
            <TokenLogo url={null} mint={token.mint} symbol={token.symbol} size={40} />
            <div className={styles["titles"]}>
              <div className={styles["symRow"]}>
                <h2 className={styles["symbol"]}>{token.symbol}</h2>
                <span className={styles["metaTag"]}>{formatDexName(token.dex)}</span>
                <span className={styles["metaTag"]}>{PROGRAM_LABEL[token.program]}</span>
              </div>
              <p className={styles["name"]}>{token.name}</p>
              <button
                type="button"
                className={styles["copyMint"]}
                onClick={copyMint}
                title="Copy token mint address"
              >
                <span className={styles["mono"]}>{shortAddress(token.mint, 6)}</span>
                <span className={styles["copyCue"]}>{copied ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            className={styles["closeBtn"]}
            aria-label="Close safety research"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className={cx(styles["verdictBanner"], styles[GRADE_STYLE[grade]])}>
          <span className={styles["verdictTitle"]}>{GRADE_LABEL[grade]}</span>
          <span className={styles["verdictMeta"]}>
            {counts.passed}/{counts.total} checks passed · {age}
          </span>
        </div>

        <dl className={styles["metrics"]}>
          <div className={styles["metric"]}>
            <dt>Price</dt>
            <dd>{formatDecimalUsd(token.priceUsd)}</dd>
          </div>
          <div className={styles["metric"]}>
            <dt>FDV / MCap</dt>
            <dd>{formatCompact(token.fdvUsd)}</dd>
          </div>
          <div className={styles["metric"]}>
            <dt>Liquidity</dt>
            <dd>{formatCompact(token.liquidityUsd)}</dd>
          </div>
          <div className={styles["metric"]}>
            <dt>24h Volume</dt>
            <dd>{formatCompact(token.volume24hUsd)}</dd>
          </div>
          <div className={styles["metric"]}>
            <dt>Holders</dt>
            <dd>{formatCompactCount(token.holders ?? null)}</dd>
          </div>
          <div className={styles["metric"]}>
            <dt>Top-10 Holders</dt>
            <dd>{formatTop10Pct(token.top10HoldersPct)}</dd>
          </div>
        </dl>

        <LaunchpadIntelSection
          mint={token.mint}
          {...(initialProbe === undefined ? {} : { initialProbe })}
          {...(initialIntel === undefined ? {} : { initialIntel })}
        />

        <section className={styles["section"]} aria-label="Safety gate checks">
          <h3 className={styles["sectionTitle"]}>Fail-closed safety screening</h3>
          <ul className={styles["checkList"]}>
            {checks.map((item) => (
              <li key={item.id} className={styles["checkRow"]}>
                <span className={styles["checkLabel"]}>{item.label}</span>
                <span className={cx(styles["checkStatus"], styles[CHECK_STYLE[item.status]])}>
                  {item.detail}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {token.gates.reasons.length > 0 ? (
          <section className={styles["section"]} aria-label="Flagged screening reasons">
            <h3 className={styles["sectionTitle"]}>Flagged risks</h3>
            <ul className={styles["reasonList"]}>
              {token.gates.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className={styles["footer"]}>
          <Link
            href={tokenPath(token.mint)}
            className={styles["primaryBtn"]}
            prefetch={false}
            onClick={onClose}
          >
            Open token &amp; trade →
          </Link>
          <div className={styles["extLinks"]}>
            {solscanHref !== null ? (
              <ExternalLink href={solscanHref} title="Inspect token mint on Solscan">
                Solscan ↗
              </ExternalLink>
            ) : null}
            {gtHref !== null ? (
              <ExternalLink href={gtHref} title="Inspect liquidity pool on GeckoTerminal">
                GeckoTerminal ↗
              </ExternalLink>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
