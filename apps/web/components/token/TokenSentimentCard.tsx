"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import { useEffect, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { isSafeHref } from "../../lib/ui/links";
import {
  fetchTokenProfileCached,
  formatIsoDateShort,
  formatSignedPct,
  formatSupply,
  type TokenProfileData,
} from "./profile-types";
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
 * CoinGecko Sentiment & Fundamentals card mounted inside the `About` tab.
 * Fetches `GET /api/v1/tokens/:mint/profile` once per mint when not server-hydrated.
 * Pure SVG bars (zero inline styles), missing values always rendered as `—`.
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
  const linkItems = [
    { label: "Website", href: profile?.links.website ?? null },
    { label: "X", href: profile?.links.x ?? null },
    {
      label: "CoinGecko",
      href:
        profile?.links.coingecko ??
        (token.coingeckoId !== null
          ? `https://www.coingecko.com/en/coins/${encodeURIComponent(token.coingeckoId)}`
          : null),
    },
  ].filter(
    (item): item is { label: string; href: string } => item.href !== null && isSafeHref(item.href),
  );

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

      {profile?.description || linkItems.length > 0 ? (
        <div className={styles["overviewBlock"]}>
          {profile?.description ? <p className={styles["desc"]}>{profile.description}</p> : null}
          {linkItems.length > 0 ? (
            <div className={styles["links"]}>
              {linkItems.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles["linkPill"]}
                >
                  {item.label} ↗
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
