"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import { formatCompact, formatCompactCount, formatUsd } from "../../lib/market/catalog";
import { isSafeHref } from "../../lib/ui/links";
import {
  fetchTokenProfileCached,
  formatIsoDateShort,
  formatSignedPct,
  formatSupply,
  projectProfileLinks,
  type TokenProfileData,
} from "./profile-types";
import { TokenOverviewBlock } from "./TokenOverviewBlock";
import styles from "./TokenSentimentCard.module.css";

export interface TokenSentimentCardProps {
  readonly token: TokenInfo;
  readonly initialProfile?: TokenProfileData | null;
}

const BAR_W = 200;
const BAR_H = 8;

function clampPct(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value));
}

function pctToneClass(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) {
    return styles["sub"] ?? "";
  }
  return value > 0 ? (styles["pos"] ?? "") : (styles["neg"] ?? "");
}

/**
 * CoinGecko Sentiment, Performance & Fundamentals card mounted inside the `About` tab.
 * Shares cached `GET /api/v1/tokens/:mint/profile` data; pure SVG bars, zero inline styles.
 */
export function TokenSentimentCard({ token, initialProfile = null }: TokenSentimentCardProps) {
  const [profile, setProfile] = useState<TokenProfileData | null>(initialProfile);
  const [loading, setLoading] = useState(initialProfile === null);

  useEffect(() => {
    if (initialProfile !== null && initialProfile.mint === token.mint) {
      setProfile(initialProfile);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void fetchTokenProfileCached(token.mint).then((data) => {
      if (!active) return;
      setProfile(data);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [token.mint, initialProfile]);

  const upPct = clampPct(profile?.sentimentUpPct);
  const downPct = clampPct(profile?.sentimentDownPct);
  const hasSentiment = upPct !== null && downPct !== null && upPct + downPct > 0;
  const bullWidth = hasSentiment ? Math.round((upPct / (upPct + downPct)) * BAR_W * 10) / 10 : 0;

  const capBase =
    profile?.maxSupply != null && profile.maxSupply > 0
      ? profile.maxSupply
      : profile?.totalSupply != null && profile.totalSupply > 0
        ? profile.totalSupply
        : null;
  const supplyPct =
    profile?.circulatingSupply != null && profile.circulatingSupply >= 0 && capBase !== null
      ? Math.max(0, Math.min(100, (profile.circulatingSupply / capBase) * 100))
      : null;
  const supplyWidth = supplyPct !== null ? Math.round((supplyPct / 100) * BAR_W * 10) / 10 : 0;

  const athDateLabel = formatIsoDateShort(profile?.athDate);
  const atlDateLabel = formatIsoDateShort(profile?.atlDate);
  const genesisLabel = formatIsoDateShort(profile?.genesisDate);
  const linkItems = projectProfileLinks(profile, token.coingeckoId, isSafeHref);
  const perfItems = [
    { label: "24h", value: profile?.change24hPct ?? null },
    { label: "7d", value: profile?.change7dPct ?? null },
    { label: "30d", value: profile?.change30dPct ?? null },
    { label: "1y", value: profile?.change1yPct ?? null },
  ].filter((item) => item.value !== null);

  const communityParts = [
    profile?.community?.twitterFollowers
      ? `${formatCompactCount(profile.community.twitterFollowers)} X`
      : null,
    profile?.community?.telegramUsers
      ? `${formatCompactCount(profile.community.telegramUsers)} Telegram`
      : null,
    profile?.community?.redditSubscribers
      ? `${formatCompactCount(profile.community.redditSubscribers)} Reddit`
      : null,
  ].filter((part): part is string => part !== null);

  return (
    <section className={styles["card"]} aria-labelledby="pd-sentiment-title" aria-busy={loading}>
      <div className={styles["head"]}>
        <h3 id="pd-sentiment-title" className={styles["title"]}>
          Sentiment &amp; fundamentals
        </h3>
        {profile?.marketCapRank != null ? (
          <span className={styles["rankPill"]}>Rank #{profile.marketCapRank}</span>
        ) : null}
      </div>

      <div className={styles["sentimentBlock"]}>
        <div className={styles["sentimentLabels"]}>
          {hasSentiment ? (
            <>
              <span className={styles["bull"]}>Bullish {upPct.toFixed(1)}%</span>
              <span className={styles["muted"]}>Community sentiment</span>
              <span className={styles["bear"]}>Bearish {downPct.toFixed(1)}%</span>
            </>
          ) : (
            <>
              <span className={styles["muted"]}>Community sentiment</span>
              <span className={styles["muted"]}>{loading ? "Loading…" : "—"}</span>
            </>
          )}
        </div>
        <svg
          viewBox={`0 0 ${BAR_W} ${BAR_H}`}
          preserveAspectRatio="none"
          className={styles["barSvg"]}
          role="img"
          aria-label={
            hasSentiment
              ? `Community sentiment ${upPct.toFixed(1)}% bullish, ${downPct.toFixed(1)}% bearish`
              : "Community sentiment unavailable"
          }
        >
          <rect
            x={0}
            y={0}
            width={BAR_W}
            height={BAR_H}
            rx={4}
            fill={hasSentiment ? "var(--negative)" : "var(--surface-raised)"}
          />
          {hasSentiment && bullWidth > 0 ? (
            <rect x={0} y={0} width={bullWidth} height={BAR_H} rx={4} fill="var(--positive)" />
          ) : null}
        </svg>
      </div>

      {perfItems.length > 0 ? (
        <dl className={styles["perfRow"]} aria-label="Price performance">
          {perfItems.map((item) => (
            <div key={item.label} className={styles["perfCell"]}>
              <dt>{item.label}</dt>
              <dd className={pctToneClass(item.value)}>{formatSignedPct(item.value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <dl className={styles["grid"]}>
        <div className={styles["stat"]}>
          <dt>All-time high</dt>
          <dd>
            <span>{formatUsd(profile?.athUsd ?? null)}</span>
            {profile?.athChangePct != null ? (
              <span className={pctToneClass(profile.athChangePct)}>
                {formatSignedPct(profile.athChangePct)}
              </span>
            ) : null}
            {athDateLabel !== null ? <span className={styles["sub"]}>{athDateLabel}</span> : null}
          </dd>
        </div>

        <div className={styles["stat"]}>
          <dt>All-time low</dt>
          <dd>
            <span>{formatUsd(profile?.atlUsd ?? null)}</span>
            {profile?.atlChangePct != null ? (
              <span className={pctToneClass(profile.atlChangePct)}>
                {formatSignedPct(profile.atlChangePct)}
              </span>
            ) : null}
            {atlDateLabel !== null ? <span className={styles["sub"]}>{atlDateLabel}</span> : null}
          </dd>
        </div>

        <div className={styles["stat"]}>
          <dt>Market cap rank</dt>
          <dd>{profile?.marketCapRank != null ? `#${profile.marketCapRank}` : "—"}</dd>
        </div>

        <div className={styles["stat"]}>
          <dt>Fully diluted valuation</dt>
          <dd>{formatCompact(profile?.fdvUsd ?? null)}</dd>
        </div>

        {profile?.watchlistUsers != null ? (
          <div className={styles["stat"]}>
            <dt>CoinGecko watchlists</dt>
            <dd>{formatCompactCount(profile.watchlistUsers)}</dd>
          </div>
        ) : null}

        {genesisLabel !== null ? (
          <div className={styles["stat"]}>
            <dt>Genesis date</dt>
            <dd>{genesisLabel}</dd>
          </div>
        ) : null}

        {communityParts.length > 0 ? (
          <div className={styles["statWide"]}>
            <dt>Community</dt>
            <dd>{communityParts.join(" · ")}</dd>
          </div>
        ) : null}
      </dl>

      <div className={styles["supplyBlock"]}>
        <div className={styles["supplyHead"]}>
          <span>Supply progress</span>
          <span className={styles["supplyPct"]}>
            {supplyPct !== null ? `${supplyPct.toFixed(1)}% circulating` : "—"}
          </span>
        </div>
        <svg
          viewBox={`0 0 ${BAR_W} ${BAR_H}`}
          preserveAspectRatio="none"
          className={styles["barSvg"]}
          role="img"
          aria-label={
            supplyPct !== null
              ? `${supplyPct.toFixed(1)}% of supply circulating`
              : "Supply progress unavailable"
          }
        >
          <rect x={0} y={0} width={BAR_W} height={BAR_H} rx={4} fill="var(--surface-raised)" />
          {supplyWidth > 0 ? (
            <rect x={0} y={0} width={supplyWidth} height={BAR_H} rx={4} fill="var(--primary)" />
          ) : null}
        </svg>
        <dl className={styles["supplyRow"]}>
          <div className={styles["stat"]}>
            <dt>Circulating</dt>
            <dd>{formatSupply(profile?.circulatingSupply)}</dd>
          </div>
          <div className={styles["stat"]}>
            <dt>Total supply</dt>
            <dd>{formatSupply(profile?.totalSupply)}</dd>
          </div>
          <div className={styles["stat"]}>
            <dt>Max supply</dt>
            <dd>{formatSupply(profile?.maxSupply)}</dd>
          </div>
        </dl>
      </div>

      <TokenOverviewBlock
        key={token.mint}
        description={profile?.description ?? null}
        categories={profile?.categories ?? []}
        links={linkItems}
      />
    </section>
  );
}
