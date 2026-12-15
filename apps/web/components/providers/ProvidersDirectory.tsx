"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { PROVIDER_CATEGORIES, PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { DeliveryRecordCard } from "../account/DeliveryRecordCard";
import type { PerpsMarketsResponse, PerpsVenueStatus } from "../markets/types";
import {
  DIRECT_SOLANA_AMMS,
  ExecutionLayers,
  matchesVenueQuery,
  PERPS_VENUE_META,
} from "./ExecutionLayers";
import { ProviderCard, ProviderListHeader, ProviderListRow } from "./ProviderCard";
import {
  buildProvidersUrl,
  type ProvidersSectionId,
  ProvidersToolbar,
  type ProvidersViewMode,
  type ProviderTabId,
  parseProvidersUrl,
} from "./ProvidersToolbar";
import styles from "./providers.module.css";
import { SystemStatusStrip } from "./SystemStatusStrip";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface ProvidersDirectoryProps {
  readonly initialSection?: ProvidersSectionId;
  readonly initialTab?: ProviderTabId;
  readonly initialLiveOnly?: boolean;
  readonly initialView?: ProvidersViewMode;
  /** When true (inside `/explore?tab=providers`), avoids taking over `/providers` URL or duplicating `<h1>`. */
  readonly embedded?: boolean;
}

/** Providers Hub: status capsule, All venues | Track record switcher, sticky tabs, and 3 venue layers. */
export function ProvidersDirectory({
  initialSection = "venues",
  initialTab = "all",
  initialLiveOnly = false,
  initialView = "grid",
  embedded = false,
}: ProvidersDirectoryProps = {}) {
  const [section, setSection] = useState<ProvidersSectionId>(initialSection);
  const [tab, setTab] = useState<ProviderTabId>(initialTab);
  const [liveOnly, setLiveOnly] = useState(initialLiveOnly);
  const [view, setView] = useState<ProvidersViewMode>(initialView);
  const [query, setQuery] = useState("");
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const [perpsVenues, setPerpsVenues] = useState<readonly PerpsVenueStatus[] | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.search.length > 1) {
      const parsed = parseProvidersUrl(window.location.search);
      setSection(parsed.section);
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
    (
      nextTab: ProviderTabId,
      nextLive: boolean,
      nextView: ProvidersViewMode,
      nextSection: ProvidersSectionId,
    ) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildProvidersUrl(nextTab, nextLive, nextView, nextSection);
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [],
  );

  const selectSection = (next: ProvidersSectionId) => {
    setSection(next);
    syncUrl(tab, liveOnly, view, next);
  };

  const selectTab = (next: ProviderTabId) => {
    setTab(next);
    syncUrl(next, liveOnly, view, section);
  };

  const toggleLiveOnly = (next: boolean) => {
    setLiveOnly(next);
    syncUrl(tab, next, view, section);
  };

  const selectView = (next: ProvidersViewMode) => {
    setView(next);
    syncUrl(tab, liveOnly, next, section);
  };

  const byId = useMemo(
    () => new Map((meta.data?.providers ?? []).map((p) => [p.id, p])),
    [meta.data],
  );
  const perpsById = useMemo(
    () => new Map((perpsVenues ?? []).map((v) => [v.venue, v])),
    [perpsVenues],
  );
  const livePerpMarkets =
    perpsVenues !== null ? perpsVenues.reduce((sum, v) => sum + (v.ok ? v.count : 0), 0) : null;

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
      <SystemStatusStrip
        meta={meta.data}
        hasError={meta.error !== null}
        directAmmCount={DIRECT_SOLANA_AMMS.length}
        perpsVenueCount={PERPS_VENUE_META.length}
        livePerpMarkets={livePerpMarkets}
      />

      <header className={styles["dirHead"]}>
        {!embedded ? (
          <h1 className={styles["srOnly"]}>
            {section === "track-record" ? "Track record" : "All venues"}
          </h1>
        ) : null}
        <div className={styles["dirTitleRow"]} role="tablist" aria-label="Providers sections">
          <button
            type="button"
            role="tab"
            aria-selected={section === "venues"}
            className={cx(
              styles["dirTab"],
              embedded && styles["dirTabCompact"],
              section === "venues" && styles["dirTabActive"],
            )}
            onClick={() => selectSection("venues")}
          >
            All venues
          </button>
          <span
            className={cx(styles["dirDivider"], embedded && styles["dirDividerCompact"])}
            aria-hidden="true"
          />
          <button
            type="button"
            role="tab"
            aria-selected={section === "track-record"}
            className={cx(
              styles["dirTab"],
              embedded && styles["dirTabCompact"],
              section === "track-record" && styles["dirTabActive"],
            )}
            onClick={() => selectSection("track-record")}
          >
            Track record
          </button>
        </div>
      </header>

      {section === "track-record" ? (
        <DeliveryRecordCard />
      ) : (
        <>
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
            <div className={styles["sections"]}>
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
                  {view === "list" ? (
                    <div className={styles["list"]}>
                      <ProviderListHeader venueLabel="Provider" />
                      <ul className={styles["listRows"]}>
                        {members.map((profile, idx) => (
                          <li key={profile.id}>
                            <ProviderListRow
                              profile={profile}
                              view={byId.get(profile.id)}
                              rank={idx + 1}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <ul className={styles["cards"]}>
                      {members.map((profile) => (
                        <li key={profile.id}>
                          <ProviderCard profile={profile} view={byId.get(profile.id)} />
                        </li>
                      ))}
                    </ul>
                  )}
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
            </div>
          )}
        </>
      )}

      {!embedded ? (
        <p className={styles["footNote"]}>
          How offers are ranked and protected: <Link href="/faq">FAQ</Link> ·{" "}
          <Link href="/perps">Solana Perps</Link>
        </p>
      ) : null}
    </article>
  );
}
