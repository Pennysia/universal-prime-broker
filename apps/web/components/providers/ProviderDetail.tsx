"use client";

import Link from "next/link";
import { useResource } from "../../lib/api/useResource";
import type { ProviderCategoryId, ProviderProfile } from "../../lib/providers/catalog";
import { ProviderLogo } from "../ui/ProviderLogo";
import { type ProviderDetailTabId, ProviderDetailTabs } from "./ProviderDetailTabs";
import styles from "./providers.module.css";

const X_BRAND_PATH =
  "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z";

const LINE_ICON_PATHS = {
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </>
  ),
  docs: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
      <path d="M8 7.5h8M8 11h6" />
    </>
  ),
} as const;

function ExternalButton({
  href,
  label,
  icon,
}: {
  readonly href: string;
  readonly label: string;
  readonly icon: "globe" | "x" | "docs";
}) {
  return (
    <a className={styles["extBtn"]} href={href} target="_blank" rel="noopener noreferrer">
      {icon === "x" ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={X_BRAND_PATH} />
        </svg>
      ) : (
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {LINE_ICON_PATHS[icon]}
        </svg>
      )}
      <span>{label}</span>
    </a>
  );
}

const CATEGORY_NOTE: Readonly<Record<ProviderCategoryId, string>> = {
  aggregator: "Routes across Solana liquidity pools for best net output",
  rfq: "Firm market-maker quotes with zero AMM price impact",
  amm: "Direct on-chain Solana liquidity pools & orderbooks",
};

/** Single provider detail page: live status, official brand links, stats, and tabbed details. */
export function ProviderDetail({
  profile,
  initialTab = "overview",
}: {
  readonly profile: ProviderProfile;
  readonly initialTab?: ProviderDetailTabId;
}) {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const live = meta.data?.providers.find((p) => p.id === profile.id) ?? null;
  const statusText = live === null ? "Checking…" : live.enabled ? "Live" : "Offline";
  const statusDetail =
    live === null
      ? "Checking live venue availability"
      : live.enabled
        ? "Actively quoting live Solana swaps"
        : "Currently offline for live routing";

  return (
    <article className={styles["page"]}>
      <nav className={styles["crumbs"]} aria-label="Breadcrumb">
        <Link href="/explore?tab=providers">Providers</Link>
        <span aria-hidden="true">/</span>
        <span className={styles["crumbCurrent"]} aria-current="page">
          {profile.name}
        </span>
      </nav>

      <header className={styles["detailHead"]}>
        <ProviderLogo provider={profile.id} label={profile.name} size={48} />
        <div className={styles["detailId"]}>
          <h1>{profile.name}</h1>
          <p className={styles["detailKind"]}>{profile.kindLabel}</p>
        </div>
        <nav className={styles["extLinks"]} aria-label={`${profile.name} external links`}>
          <ExternalButton href={profile.site} label="Website" icon="globe" />
          {profile.x === undefined ? null : (
            <ExternalButton href={`https://x.com/${profile.x}`} label={`@${profile.x}`} icon="x" />
          )}
          {profile.docs === undefined ? null : (
            <ExternalButton href={profile.docs} label="Docs" icon="docs" />
          )}
        </nav>
      </header>

      <p className={styles["aboutFull"]}>{profile.summary}</p>

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>Status</dt>
          <dd className={styles["statValue"]}>{statusText}</dd>
          <dd className={styles["statNote"]}>{statusDetail}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Venue type</dt>
          <dd className={styles["statValue"]}>{profile.kindLabel}</dd>
          <dd className={styles["statNote"]}>{CATEGORY_NOTE[profile.category]}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>On-chain guard</dt>
          <dd className={styles["statValue"]}>Enforced</dd>
          <dd className={styles["statNote"]}>
            Minimum output asserted on-chain and simulated before you sign
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Platform fee</dt>
          <dd className={styles["statValue"]}>0%</dd>
          <dd className={styles["statNote"]}>No Pennysia fee; ranked purely on net output</dd>
        </div>
      </dl>

      <ProviderDetailTabs profile={profile} initialTab={initialTab} />

      <p className={styles["footNote"]}>
        <Link href="/explore?tab=providers">All providers</Link> · <Link href="/faq">FAQ</Link> ·{" "}
        <Link href="/providers#status">Live status</Link>
      </p>
    </article>
  );
}
