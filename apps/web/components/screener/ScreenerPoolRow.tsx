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
import type { UniverseTokenWire } from "../markets/intelligence-types";
import { BuyFlowBar } from "../ui/BuyFlowBar";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { profileLabel } from "./decision-log";
import styles from "./Screener.module.css";
import { ScreenerRiskDrawer } from "./ScreenerRiskDrawer";
import type { ScreenedPoolWire, ScreenerSignalWire } from "./screener-types";
import { resolveFdvToReserve } from "./screener-view";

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
  if (ev.verdict === "actionable") return styles["scoreBadgeGood"] ?? "";
  if (ev.verdict === "watch") return styles["scoreBadgeWarn"] ?? "";
  return styles["scoreBadgeBad"] ?? "";
}

function formatAge(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${hours.toFixed(0)}h`;
  return `${Math.round(hours / 24)}d`;
}

function formatFdvToLiq(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio) || ratio <= 0) return "—";
  if (ratio >= 1000) return `${(ratio / 1000).toFixed(1)}Kx`;
  if (ratio >= 100) return `${Math.round(ratio)}x`;
  return `${ratio.toFixed(1)}x`;
}

function flow1hTone(buys1h: number | null | undefined, sells1h: number | null | undefined): string {
  if (buys1h == null || sells1h == null) return styles["mutedText"] ?? "";
  if (buys1h > sells1h) return styles["buyUp"] ?? "";
  if (buys1h < sells1h) return styles["buyDown"] ?? "";
  return styles["mutedText"] ?? "";
}

export interface ScreenerPoolRowProps {
  readonly rank: number;
  readonly pool: ScreenedPoolWire;
  readonly evaluation: ScreenerEvaluation;
  readonly extraPools: number;
  readonly isOpen: boolean;
  readonly intel: TokenIntelPayload | null;
  readonly universeToken?: UniverseTokenWire | null;
  readonly isLoadingIntel: boolean;
  readonly fetchFn?: typeof fetch;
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
  universeToken = null,
  isLoadingIntel,
  fetchFn,
  onToggleInspect,
}: ScreenerPoolRowProps) {
  const [copied, setCopied] = useState(false);
  const isVerified =
    pool.reviewedSymbol !== null ||
    (universeToken !== null && (universeToken.verified ?? universeToken.tier === "reviewed"));
  const tradeKey =
    pool.reviewedSymbol ??
    (universeToken?.tier === "reviewed" ? universeToken.symbol : pool.baseTokenMint);
  const tradeHref = tradeKey !== null ? tokenPath(tradeKey) : null;
  const baseSym =
    pool.reviewedSymbol ?? universeToken?.symbol ?? pool.name.split("/")[0]?.trim() ?? "Token";
  const logoUrl =
    universeToken?.logoUrl ??
    (pool.baseTokenMint !== null ? LOGO_BY_MINT.get(pool.baseTokenMint) : null) ??
    intel?.info?.imageUrl ??
    null;
  const buyPct = pool.buyPressurePct;
  const fdvToLiq = resolveFdvToReserve(pool);
  const has1hTx = pool.buys1h != null || pool.sells1h != null;
  const dexLabel = pool.dex ? pool.dex.replace(/[-_]+/g, " ") : null;
  const ageLabel = pool.ageHours !== null ? formatAge(pool.ageHours) : null;
  const poolContext = [dexLabel, ageLabel].filter((v): v is string => v !== null).join(" · ");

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
        <td className={styles["colPool"]}>
          <div className={styles["pairRow"]}>
            <span className={styles["rankInline"]}>{rank}</span>
            <TokenLogo url={logoUrl} symbol={baseSym} mint={pool.baseTokenMint} size={28} />
            <div className={styles["pairCell"]}>
              <div className={styles["pairTop"]}>
                {tradeHref !== null ? (
                  <Link href={tradeHref} className={styles["pairLink"]}>
                    {pool.name}
                  </Link>
                ) : (
                  <span className={styles["pairLink"]}>{pool.name}</span>
                )}
                {isVerified ? (
                  // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                  <img
                    className={styles["verifiedIcon"]}
                    src="/brand/verified-badge.png"
                    width={15}
                    height={15}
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
                {poolContext ? <span className={styles["dexTag"]}>{poolContext}</span> : null}
                {pool.reviewedSymbol !== null ? (
                  <span className={styles["subMeta"]}>
                    {poolContext ? "· " : ""}
                    {profileLabel(evaluation.assetProfile)}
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
            className={cx(styles["scoreBadge"], scoreToneClass(evaluation))}
            title={evaluation.summary}
          >
            {evaluation.score}
          </span>
        </td>
        <td className={cx(styles["num"], styles["priceCell"])}>{formatUsd(pool.priceUsd)}</td>
        <td className={cx(styles["num"], styles["hideSm"])}>
          <ChangeBadge
            value={pool.change5mPct}
            variant="arrow"
            className={styles["tableChange"] ?? ""}
          />
        </td>
        <td className={styles["num"]}>
          <ChangeBadge
            value={pool.change24hPct}
            variant="arrow"
            className={styles["tableChange"] ?? ""}
          />
        </td>
        <td className={cx(styles["num"], styles["hideMd"])}>
          <div className={styles["stackMetric"]}>
            <span>{formatCompact(pool.volume1hUsd ?? null)}</span>
            {has1hTx ? (
              <span className={cx(styles["subMetric"], flow1hTone(pool.buys1h, pool.sells1h))}>
                {pool.buys1h ?? "—"}B / {pool.sells1h ?? "—"}S
              </span>
            ) : null}
          </div>
        </td>
        <td className={styles["num"]}>{formatCompact(pool.volume24hUsd)}</td>
        <td className={cx(styles["num"], styles["hideSm"])}>
          <div className={styles["stackMetric"]}>
            <span>{formatCompact(pool.reserveUsd)}</span>
            {pool.turnoverRatio !== null ? (
              <span className={styles["subMetricMuted"]} title="24h Volume / Liquidity turnover">
                {pool.turnoverRatio.toFixed(2)}x
              </span>
            ) : null}
          </div>
        </td>
        <td className={cx(styles["num"], styles["hideLg"])}>{formatFdvToLiq(fdvToLiq)}</td>
        <td className={styles["num"]}>
          <BuyFlowBar pct={buyPct} />
        </td>
        <td className={styles["hideMd"]}>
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
        <td className={cx(styles["num"], styles["colActions"])}>
          <div className={styles["actionsCell"]}>
            {pool.baseTokenMint !== null ? (
              <button
                type="button"
                className={cx(styles["inspectBtn"], isOpen && styles["inspectBtnOpen"])}
                aria-expanded={isOpen}
                onClick={() => onToggleInspect(pool)}
              >
                {isOpen ? "Hide" : "Risk"}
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
          <td colSpan={13} className={styles["drawerCell"]}>
            <ScreenerRiskDrawer
              mint={pool.baseTokenMint}
              loading={isLoadingIntel}
              intel={intel}
              evaluation={evaluation}
              tradeHref={tradeHref}
              {...(fetchFn === undefined ? {} : { fetchFn })}
            />
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}
