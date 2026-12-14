"use client";

import Link from "next/link";
import { useEffect } from "react";
import { type EnrichedToken, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { formatDecimalUsd } from "../markets/markets-model";
import type { LaunchpadToken } from "../markets/types";
import { TokenLogo } from "../ui/TokenLogo";
import {
  HIGHLIGHT_FEEDS,
  type HighlightFeedId,
  renderFeedRightMetric,
  selectHighlightFeedTokens,
} from "./ExploreFeedCards";
import styles from "./ExploreFeedCards.module.css";
import { formatDexName, formatLaunchpadAge, launchpadGateCounts } from "./explore-launchpad";

export interface ExploreFeedModalProps {
  readonly feed: HighlightFeedId | null;
  readonly tokens: readonly EnrichedToken[];
  readonly newTokens: readonly LaunchpadToken[];
  readonly verifiedOnly: boolean;
  readonly onSwitchFeed?: (feed: HighlightFeedId) => void;
  readonly onClose: () => void;
  readonly onInspectSafety: (token: LaunchpadToken) => void;
}

/** Pop-up modal displaying the Top 10 tokens when a user clicks one of the highlight cards on `/explore`. */
export function ExploreFeedModal({
  feed,
  tokens,
  newTokens,
  verifiedOnly,
  onSwitchFeed,
  onClose,
  onInspectSafety,
}: ExploreFeedModalProps) {
  useEffect(() => {
    if (feed === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [feed, onClose]);

  if (feed === null) return null;

  const meta = HIGHLIGHT_FEEDS.find((f) => f.id === feed) ?? HIGHLIGHT_FEEDS[0];
  if (!meta) return null;
  const byMint = new Map<string, EnrichedToken>(tokens.map((t) => [t.mint, t]));
  const rows = selectHighlightFeedTokens(feed, tokens, newTokens, byMint, 10, verifiedOnly);

  return (
    <div
      className={styles["backdrop"]}
      role="dialog"
      aria-modal="true"
      aria-label={`${meta.title} Top 10`}
    >
      <button
        type="button"
        className={styles["scrim"]}
        aria-label={`Close ${meta.title} modal`}
        onClick={onClose}
      />
      <div className={styles["modal"]}>
        <div className={styles["modalHead"]}>
          <div className={styles["modalTitleWrap"]}>
            <svg
              className={cx(styles["headIcon"], styles[meta.iconClass])}
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d={meta.iconPath} />
            </svg>
            <h2 className={styles["modalTitle"]}>{meta.title}</h2>
            <span className={styles["modalBadge"]}>Top {rows.length}</span>
            {(feed === "gainers" || feed === "losers") && onSwitchFeed !== undefined ? (
              <fieldset
                className={styles["moverSwitch"]}
                aria-label="Switch top 10 gainers or losers"
              >
                <button
                  type="button"
                  className={cx(styles["switchBtn"], feed === "gainers" && styles["switchBtnUp"])}
                  aria-pressed={feed === "gainers"}
                  onClick={() => onSwitchFeed("gainers")}
                >
                  Gainers
                </button>
                <button
                  type="button"
                  className={cx(styles["switchBtn"], feed === "losers" && styles["switchBtnDown"])}
                  aria-pressed={feed === "losers"}
                  onClick={() => onSwitchFeed("losers")}
                >
                  Losers
                </button>
              </fieldset>
            ) : null}
          </div>
          <button
            type="button"
            className={styles["closeBtn"]}
            aria-label={`Close ${meta.title}`}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        {rows.length === 0 ? (
          <div className={styles["empty"]}>No tokens match this feed right now.</div>
        ) : (
          <ol className={styles["modalList"]}>
            {rows.map((token, idx) => {
              const launchpad = token.launchpad ?? null;
              const isVerified = token.verified !== false;
              const href = isVerified ? tokenPath(token.symbol) : tokenPath(token.mint);
              const priceText =
                launchpad !== null
                  ? formatDecimalUsd(launchpad.priceUsd)
                  : formatUsd(token.priceUsd);
              const sub =
                launchpad !== null
                  ? `${token.name} · ${formatDexName(launchpad.dex)} · ${formatLaunchpadAge(launchpad.createdAt, launchpad.observedAt)}`
                  : token.name;
              const counts = launchpad ? launchpadGateCounts(launchpad) : null;

              return (
                <li
                  key={`${token.mint}-${token.referencePool ?? "m"}`}
                  className={styles["modalItem"]}
                >
                  <Link
                    href={href}
                    className={styles["modalRowLink"]}
                    prefetch={false}
                    onClick={onClose}
                  >
                    <span className={styles["modalIdent"]}>
                      <span className={styles["rank"]}>{idx + 1}</span>
                      <TokenLogo
                        url={token.logoUrl}
                        mint={token.mint}
                        symbol={token.symbol}
                        size={32}
                      />
                      <span className={styles["modalNames"]}>
                        <span className={styles["modalSymRow"]}>
                          <span className={styles["modalSym"]}>{token.symbol}</span>
                          {isVerified ? (
                            // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                            <img
                              src="/brand/verified-badge.png"
                              width={16}
                              height={16}
                              alt="Verified"
                            />
                          ) : null}
                        </span>
                        <span className={styles["modalSub"]}>{sub}</span>
                      </span>
                    </span>
                    <span className={styles["modalMetrics"]}>
                      <span className={styles["modalPrice"]}>{priceText}</span>
                      <span className={styles["right"]}>{renderFeedRightMetric(feed, token)}</span>
                    </span>
                  </Link>
                  {launchpad !== null && counts !== null ? (
                    <button
                      type="button"
                      className={styles["researchPill"]}
                      onClick={() => onInspectSafety(launchpad)}
                    >
                      Research ({counts.passed}/{counts.total})
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
