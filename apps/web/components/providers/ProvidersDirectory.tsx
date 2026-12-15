"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { PROVIDER_CATEGORIES, PROVIDER_PROFILES } from "../../lib/providers/catalog";
import type { PerpsMarketsResponse, PerpsVenueStatus } from "../markets/types";
import {
  DIRECT_SOLANA_AMMS,
  ExecutionLayers,
  matchesVenueQuery,
  PERPS_VENUE_META,
} from "./ExecutionLayers";
import { ProviderCard, ProviderListRow } from "./ProviderCard";
import {
  buildProvidersUrl,
  ProvidersToolbar,
  type ProvidersViewMode,
  type ProviderTabId,
  parseProvidersUrl,
} from "./ProvidersToolbar";
import styles from "./providers.module.css";
import { SystemStatusStrip } from "./SystemStatusStrip";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface ProvidersDirectoryProps {
  readonly initialTab?: ProviderTabId;
  readonly initialLiveOnly?: boolean;
  readonly initialView?: ProvidersViewMode;
}

/** Providers Hub: live status strip, sticky capsule tabs, List/Cards toggle, and all 3 execution layers. */
export function ProvidersDirectory({
  initialTab = "all",
  initialLiveOnly = false,
  initialView = "grid",
}: ProvidersDirectoryProps = {}) {
  const [tab, setTab] = useState<ProviderTabId>(initialTab);
  const [liveOnly, setLiveOnly] = useState(initialLiveOnly);
  const [view, setView] = useState<ProvidersViewMode>(initialView);
  const [query, setQuery] = useState("");
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const [perpsVenues, setPerpsVenues] = useState<readonly PerpsVenueStatus[] | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.search.length > 1) {
      const parsed = parseProvidersUrl(window.location.search);
      setTab(parsed.tab);
      setLiveOnly(parsed.liveOnly);
      setView(parsed.view);
    }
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

  const syncUrl = useCallback(
    (nextTab: ProviderTabId, nextLive: boolean, nextView: ProvidersViewMode) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildProvidersUrl(nextTab, nextLive, nextView);
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [],
  );

  const selectTab = (next: ProviderTabId) => {
    setTab(next);
    syncUrl(next, liveOnly, view);
  };

  const toggleLiveOnly = (next: boolean) => {
    setLiveOnly(next);
    syncUrl(tab, next, view);
  };

  const selectView = (next: ProvidersViewMode) => {
    setView(next);
    syncUrl(tab, liveOnly, next);
  };

  const byId = useMemo(
    () => new Map((meta.data?.providers ?? []).map((p) => [p.id, p])),
    [meta.data],
  );
  const perpsById = useMemo(
    () => new Map((perpsVenues ?? []).map((v) => [v.venue, v])),
    [perpsVenues],
  );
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

  const q = query.trim().toLowerCase();
  const visibleSpotCategories = useMemo(
    () =>
      PROVIDER_CATEGORIES.filter((cat) => tab === "all" || tab === cat.id)
        .map((category) => {
          const members = PROVIDER_PROFILES.filter((p) => {
            if (p.category !== category.id) return false;
            if (liveOnly && byId.get(p.id)?.enabled !== true) return false;
            if (q === "") return true;
            return (
              p.name.toLowerCase().includes(q) ||
              p.kindLabel.toLowerCase().includes(q) ||
              p.summary.toLowerCase().includes(q)
            );
          }).sort((a, b) => {
            const aOn = byId.get(a.id)?.enabled ? 1 : 0;
            const bOn = byId.get(b.id)?.enabled ? 1 : 0;
            return bOn - aOn;
          });
          return { category, members };
        })
        .filter((g) => g.members.length > 0),
    [tab, liveOnly, q, byId],
  );

  const showDirect = tab === "all" || tab === "direct";
  const showPerps = tab === "all" || tab === "perps";
  const visibleDirectCount = showDirect
    ? DIRECT_SOLANA_AMMS.filter((a) => matchesVenueQuery(a, query)).length
    : 0;
  const visiblePerpsCount = showPerps
    ? PERPS_VENUE_META.filter(
        (v) => matchesVenueQuery(v, query) && (!liveOnly || perpsById.get(v.id)?.ok === true),
      ).length
    : 0;
  const totalVisible =
    visibleSpotCategories.reduce((sum, g) => sum + g.members.length, 0) +
    visibleDirectCount +
    visiblePerpsCount;

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <h1>Providers &amp; Status</h1>
        <p className={styles["lede"]}>
          {PROVIDER_PROFILES.length} spot liquidity sources, {DIRECT_SOLANA_AMMS.length} direct
          Solana AMMs, and {PERPS_VENUE_META.length} perps venues—ranked strictly by net output with
          live feed health and on-chain minimum protection.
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

      <SystemStatusStrip meta={meta.data} hasError={meta.error !== null} />

      <div className={styles["dirHead"]}>
        <div className={styles["dirTitleRow"]}>
          <h2>All venues</h2>
          <span className={styles["countPill"]}>
            {totalVisible} {totalVisible === 1 ? "venue" : "venues"}
          </span>
        </div>
      </div>

      <ProvidersToolbar
        tab={tab}
        query={query}
        liveOnly={liveOnly}
        view={view}
        onSelectTab={selectTab}
        onQuery={setQuery}
        onLiveOnly={toggleLiveOnly}
        onView={selectView}
      />

      {totalVisible === 0 ? (
        <div className={styles["empty"]}>
          {q !== ""
            ? "No provider matches your search. Try another name or category."
            : "No live venues match the current filter right now."}
        </div>
      ) : (
        <>
          {visibleSpotCategories.map(({ category, members }) => (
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
              <ul className={view === "list" ? styles["list"] : styles["cards"]}>
                {members.map((profile) => (
                  <li key={profile.id}>
                    {view === "list" ? (
                      <ProviderListRow profile={profile} view={byId.get(profile.id)} />
                    ) : (
                      <ProviderCard profile={profile} view={byId.get(profile.id)} />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <ExecutionLayers
            perpsVenues={perpsVenues}
            showDirect={showDirect}
            showPerps={showPerps}
            query={query}
            liveOnly={liveOnly}
            view={view}
          />
        </>
      )}

      <p className={styles["footNote"]}>
        How offers are ranked and protected: <Link href="/faq">FAQ</Link> ·{" "}
        <Link href="/perps">Solana Perps</Link>
      </p>
    </article>
  );
}
