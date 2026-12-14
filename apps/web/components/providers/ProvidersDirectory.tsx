"use client";

import type { ProviderView } from "@upb/core/contract/meta";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import {
  PROVIDER_CATEGORIES,
  PROVIDER_PROFILES,
  type ProviderProfile,
  providerPath,
} from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import type { PerpsMarketsResponse, PerpsVenueStatus } from "../markets/types";
import { ProviderLogo } from "../ui/ProviderLogo";
import { DIRECT_SOLANA_AMMS, ExecutionLayers, PERPS_VENUE_META } from "./ExecutionLayers";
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

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Providers Hub: all 3 execution layers (40 Spot liquidity sources, direct Solana AMMs, 8 Perps venues). */
export function ProvidersDirectory() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const [perpsVenues, setPerpsVenues] = useState<readonly PerpsVenueStatus[] | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void defaultFetch("/api/v1/perps/markets", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<PerpsMarketsResponse>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && Array.isArray(body.venues)) {
          setPerpsVenues(body.venues);
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, []);

  const byId = new Map((meta.data?.providers ?? []).map((p) => [p.id, p]));
  const activeCount = meta.data ? meta.data.providers.filter((p) => p.enabled).length : null;
  const livePerpMarkets =
    perpsVenues !== null ? perpsVenues.reduce((sum, v) => sum + (v.ok ? v.count : 0), 0) : null;

  const stats = [
    {
      label: "Spot providers",
      value: String(PROVIDER_PROFILES.length),
      note:
        activeCount === null
          ? "Aggregators, AMMs & RFQ makers queried per swap"
          : `${activeCount} actively quoting live right now`,
    },
    {
      label: "Direct on-chain AMMs",
      value: String(DIRECT_SOLANA_AMMS.length),
      note: "Raydium, Orca, Meteora, PumpSwap, Phoenix & more",
    },
    {
      label: "Solana Perps venues",
      value: String(PERPS_VENUE_META.length),
      note:
        livePerpMarkets !== null
          ? `${livePerpMarkets} live perpetual markets across ${PERPS_VENUE_META.length} venues`
          : "Pacifica, Phoenix Perps, Jupiter Perps, GMTrade & omnichain CLOBs",
    },
    {
      label: "On-chain guard",
      value: "100%",
      note: "Every spot swap enforces your signed minimum output on-chain",
    },
  ];

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <h1>Providers</h1>
        <p className={styles["lede"]}>
          Pennysia routes across three execution layers: {PROVIDER_PROFILES.length} spot liquidity
          providers, {DIRECT_SOLANA_AMMS.length} direct on-chain Solana AMMs, and{" "}
          {PERPS_VENUE_META.length} Solana perpetual futures venues. Offers are ranked strictly by
          net output after fees, with on-chain minimum protection and pre-sign simulation.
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
        const members = PROVIDER_PROFILES.filter((p) => p.category === category.id).sort((a, b) => {
          const aOn = byId.get(a.id)?.enabled ? 1 : 0;
          const bOn = byId.get(b.id)?.enabled ? 1 : 0;
          return bOn - aOn;
        });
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

      <ExecutionLayers perpsVenues={perpsVenues} />

      <p className={styles["footNote"]}>
        How offers are ranked and protected: <Link href="/how-it-works">How it works</Link> ·{" "}
        <Link href="/perps">Solana Perps</Link> · <Link href="/status">Live data status</Link>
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
