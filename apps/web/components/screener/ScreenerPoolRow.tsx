"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { Fragment, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { BookmarkButton } from "../home/BookmarkButton";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { profileLabel } from "./decision-log";
import styles from "./Screener.module.css";
import { ScreenerRiskDrawer } from "./ScreenerRiskDrawer";
import type { ScreenedPoolWire, ScreenerSignalWire } from "./screener-types";

const LOGO_BY_MINT = new Map<string, string | null>(
  REVIEWED_TOKENS.map((t) => [t.mint, t.logoUrl ?? null]),
);

function signalClass(tone: ScreenerSignalWire["tone"]): string {
  if (tone === "positive") return styles["sigPositive"] ?? "";
  if (tone === "negative") return styles["sigNegative"] ?? "";
  if (tone === "warn") return styles["sigWarn"] ?? "";
  return styles["sigNeutral"] ?? "";
}

function scoreToneClass(ev: ScreenerEvaluation): string {
  if (ev.verdict === "actionable") return styles["scoreGood"] ?? "";
  if (ev.verdict === "watch") return styles["scoreWarn"] ?? "";
  return styles["scoreBad"] ?? "";
}

function buyToneClass(pct: number | null): string {
  if (pct === null) return styles["mutedText"] ?? "";
  if (pct >= 55) return styles["buyUp"] ?? "";
  if (pct >= 45) return styles["buyMid"] ?? "";
  return styles["buyDown"] ?? "";
}

function formatAge(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${hours.toFixed(0)}h`;
  return `${Math.round(hours / 24)}d`;
}

export interface ScreenerPoolRowProps {
  readonly rank: number;
  readonly pool: ScreenedPoolWire;
  readonly evaluation: ScreenerEvaluation;
  readonly extraPools: number;
  readonly isOpen: boolean;
  readonly intel: TokenIntelPayload | null;
  readonly isLoadingIntel: boolean;
  readonly onToggleInspect: (pool: ScreenedPoolWire) => void;
}

/** Single screened pool row styled to match the Trending / All Markets token list table. */
export function ScreenerPoolRow({
  rank,
  pool,
  evaluation,
  extraPools,
  isOpen,
  intel,
  isLoadingIntel,
  onToggleInspect,
}: ScreenerPoolRowProps) {
  const [copied, setCopied] = useState(false);
  const tradeKey = pool.reviewedSymbol ?? pool.baseTokenMint;
  const tradeHref = tradeKey !== null ? tokenPath(tradeKey) : null;
  const baseSym = pool.reviewedSymbol ?? pool.name.split("/")[0]?.trim() ?? "Token";
  const logoUrl =
    (pool.baseTokenMint !== null ? LOGO_BY_MINT.get(pool.baseTokenMint) : null) ??
    intel?.info?.imageUrl ??
    null;
  const buyPct = pool.buyPressurePct;

  const copyMint = () => {
    if (pool.baseTokenMint === null || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(pool.baseTokenMint).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <Fragment>
      <tr>
        <td className={styles["colWatch"]}>
          {pool.baseTokenMint !== null ? (
            <BookmarkButton mint={pool.baseTokenMint} symbol={baseSym} />
          ) : null}
        </td>
        <td className={styles["colRank"]}>{rank}</td>
        <td>
          <div className={styles["pairRow"]}>
            <TokenLogo url={logoUrl} symbol={baseSym} mint={pool.baseTokenMint} size={32} />
            <div className={styles["pairCell"]}>
              <div className={styles["pairTop"]}>
                {tradeHref !== null ? (
                  <Link href={tradeHref} className={styles["pairLink"]}>
                    {pool.name}
                  </Link>
                ) : (
                  <span className={styles["pairLink"]}>{pool.name}</span>
                )}
                {pool.reviewedSymbol !== null ? (
                  // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                  <img
                    className={styles["verifiedIcon"]}
                    src="/brand/verified-badge.png"
                    width={17}
                    height={17}
                    alt="Verified"
                  />
                ) : null}
                {extraPools > 0 ? (
                  <span
                    className={styles["extraPoolTag"]}
                    title={`${extraPools} other ${extraPools === 1 ? "pool" : "pools"} hidden — turn off "1 per token" to view`}
                  >
                    +{extraPools}
                  </span>
                ) : null}
              </div>
              <div className={styles["subMetaRow"]}>
                {pool.reviewedSymbol !== null ? (
                  <span className={styles["subMeta"]}>
                    {pool.reviewedSymbol} · {profileLabel(evaluation.assetProfile)}
                  </span>
                ) : pool.baseTokenMint !== null ? (
                  <button
                    type="button"
                    className={styles["copyMintBtn"]}
                    title={`Copy ${pool.baseTokenMint}`}
                    onClick={copyMint}
                  >
                    <span>{copied ? "Copied" : shortAddress(pool.baseTokenMint)}</span>
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      {copied ? (
                        <path d="M20 6 9 17l-5-5" />
                      ) : (
                        <>
                          <rect x="9" y="9" width="13" height="13" rx="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </>
                      )}
                    </svg>
                  </button>
                ) : (
                  <span className={styles["subMeta"]}>{shortAddress(pool.poolAddress)}</span>
                )}
              </div>
            </div>
          </div>
        </td>
        <td className={styles["num"]}>
          <span
            className={cx(styles["scoreNum"], scoreToneClass(evaluation))}
            title={evaluation.summary}
          >
            {evaluation.score}
          </span>
        </td>
        <td>
          <span className={styles["dexTag"]}>
            {pool.dex ? pool.dex.replace(/[-_]+/g, " ") : "—"}
          </span>
        </td>
        <td className={cx(styles["num"], styles["priceCell"])}>{formatUsd(pool.priceUsd)}</td>
        <td className={styles["num"]}>
          <ChangeBadge
            value={pool.change24hPct}
            variant="arrow"
            className={styles["tableChange"] ?? ""}
          />
        </td>
        <td className={styles["num"]}>{formatCompact(pool.volume24hUsd)}</td>
        <td className={styles["num"]}>{formatCompact(pool.reserveUsd)}</td>
        <td className={styles["num"]}>
          {pool.turnoverRatio !== null ? `${pool.turnoverRatio.toFixed(2)}x` : "—"}
        </td>
        <td className={styles["num"]}>{formatAge(pool.ageHours)}</td>
        <td className={cx(styles["num"], buyToneClass(buyPct))}>
          {buyPct !== null ? `${Math.round(buyPct)}%` : "—"}
        </td>
        <td>
          <div className={styles["signalsCell"]}>
            {pool.signals.length === 0 ? (
              <span className={styles["mutedText"]}>—</span>
            ) : (
              pool.signals.slice(0, 2).map((sig) => (
                <span key={sig.code} className={cx(styles["sigPill"], signalClass(sig.tone))}>
                  {sig.label}
                </span>
              ))
            )}
          </div>
        </td>
        <td className={styles["num"]}>
          <div className={styles["actionsCell"]}>
            {pool.baseTokenMint !== null ? (
              <button
                type="button"
                className={styles["inspectBtn"]}
                aria-expanded={isOpen}
                onClick={() => onToggleInspect(pool)}
              >
                {isOpen ? "Hide risk" : "Risk"}
              </button>
            ) : null}
            {tradeHref !== null ? (
              <Link href={tradeHref} className={styles["tradeLink"]}>
                Trade →
              </Link>
            ) : null}
          </div>
        </td>
      </tr>

      {isOpen ? (
        <tr>
          <td colSpan={14} className={styles["drawerCell"]}>
            <ScreenerRiskDrawer
              loading={isLoadingIntel}
              intel={intel}
              evaluation={evaluation}
              tradeHref={tradeHref}
            />
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}
