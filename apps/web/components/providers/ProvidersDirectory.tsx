"use client";

import type { ProviderView } from "@upb/core/contract/meta";
import Link from "next/link";
import { useResource } from "../../lib/api/useResource";
import {
  PROVIDER_CATEGORIES,
  PROVIDER_PROFILES,
  type ProviderProfile,
  providerPath,
} from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import styles from "./providers.module.css";

type StatusTone = "up" | "warn" | "muted";

function statusOf(view: ProviderView | undefined): { text: string; tone: StatusTone } | null {
  if (view === undefined) return null;
  if (view.enabled) return { text: "Quoting", tone: "up" };
  if (view.needsKey) return { text: "Needs API key", tone: "warn" };
  return { text: "Off", tone: "muted" };
}

const STATUS_CLASS: Readonly<Record<StatusTone, string>> = {
  up: "statusUp",
  warn: "statusWarn",
  muted: "statusMuted",
};

/** Providers directory: live /api/v1/meta summary stats and category-grouped provider cards. */
export function ProvidersDirectory() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const byId = new Map((meta.data?.providers ?? []).map((p) => [p.id, p]));
  const activeCount = meta.data ? meta.data.providers.filter((p) => p.enabled).length : null;
  const keylessCount = PROVIDER_PROFILES.filter((p) => !p.keyed).length;
  const keyedCount = PROVIDER_PROFILES.length - keylessCount;

  const stats = [
    {
      label: "Liquidity sources",
      value: String(PROVIDER_PROFILES.length),
      note: "Aggregators, AMMs, and RFQ market makers queried per order",
    },
    {
      label: "Quoting now",
      value: activeCount === null ? "—" : String(activeCount),
      note: "Enabled on this server and competing on live quotes",
    },
    {
      label: "Keyless sources",
      value: String(keylessCount),
      note: `${keyedCount} additional providers activate automatically when keys are set`,
    },
    {
      label: "On-chain guard",
      value: "100%",
      note: "Every order enforces your signed minimum output on-chain",
    },
  ];

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <h1>Providers</h1>
        <p className={styles["lede"]}>
          Pennysia queries every enabled liquidity source at the same moment and ranks their offers
          strictly by what reaches your wallet after all fees. Each provider returns one swap
          instruction; Pennysia checks it against the allowlist, appends your on-chain minimum
          guard, and simulates it before you sign.
        </p>
      </header>

      <dl className={styles["stats"]}>
        {stats.map((s) => (
          <div key={s.label} className={styles["stat"]}>
            <dt>{s.label}</dt>
            <dd className={styles["statValue"]}>{s.value}</dd>
            <dd className={styles["statNote"]}>{s.note}</dd>
          </div>
        ))}
      </dl>

      {PROVIDER_CATEGORIES.map((category) => {
        const members = PROVIDER_PROFILES.filter((p) => p.category === category.id);
        if (members.length === 0) return null;
        return (
          <section
            key={category.id}
            className={styles["section"]}
            aria-labelledby={`cat-${category.id}`}
          >
            <div className={styles["catHead"]}>
              <h2 id={`cat-${category.id}`}>
                {category.label} <span className={styles["count"]}>{members.length}</span>
              </h2>
              <p>{category.about}</p>
            </div>
            <ul className={styles["cards"]}>
              {members.map((profile) => (
                <li key={profile.id}>
                  <ProviderCard profile={profile} view={byId.get(profile.id)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <p className={styles["footNote"]}>
        How offers are ranked and protected: <Link href="/how-it-works">How it works</Link> ·{" "}
        <Link href="/status">Live data status</Link>
      </p>
    </article>
  );
}

function ProviderCard({
  profile,
  view,
}: {
  profile: ProviderProfile;
  view: ProviderView | undefined;
}) {
  const status = statusOf(view);
  return (
    <Link href={providerPath(profile.id)} className={styles["card"]}>
      <span className={styles["cardHead"]}>
        <ProviderLogo provider={profile.id} label={profile.name} size={40} />
        <span className={styles["cardName"]}>{profile.name}</span>
        {status === null ? null : (
          <span className={cx(styles["status"], styles[STATUS_CLASS[status.tone]])}>
            {status.text}
          </span>
        )}
      </span>
      <span className={styles["about"]}>{profile.summary}</span>
      <span className={styles["cardFoot"]}>
        <span>{profile.keyed ? "API key" : "Keyless"}</span>
        <span>·</span>
        <span>Guarded on-chain</span>
        <span className={styles["go"]} aria-hidden="true">
          View
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M7 17L17 7M9 7h8v8"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </span>
    </Link>
  );
}
