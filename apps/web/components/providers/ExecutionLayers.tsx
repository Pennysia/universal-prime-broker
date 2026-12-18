"use client";

import Link from "next/link";
import { PERPS_VENUE_META } from "../../lib/providers/perps-meta";
import { cx } from "../../lib/ui/cx";
import type { PerpsVenueStatus } from "../markets/types";
import { PerpsVenueLogo } from "../ui/ProviderLogo";
import { ProviderListHeader } from "./ProviderCard";
import type { ProvidersViewMode } from "./ProvidersToolbar";
import styles from "./providers.module.css";

export { PERPS_VENUE_META };

function ArrowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M7 17L17 7M9 7h8v8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function matchesVenueQuery(
  item: { readonly name: string; readonly kind: string; readonly summary: string },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  return (
    item.name.toLowerCase().includes(q) ||
    item.kind.toLowerCase().includes(q) ||
    item.summary.toLowerCase().includes(q)
  );
}

/** Perps execution layer in the Providers tab: all 10 live Solana & omnichain perpetuals venues. */
export function ExecutionLayers({
  perpsVenues,
  showPerps = true,
  query = "",
  liveOnly = false,
  view = "grid",
}: {
  readonly perpsVenues: readonly PerpsVenueStatus[] | null;
  readonly showPerps?: boolean;
  readonly query?: string;
  readonly liveOnly?: boolean;
  readonly view?: ProvidersViewMode;
}) {
  const perpsById = new Map((perpsVenues ?? []).map((v) => [v.venue, v]));
  const perps = showPerps
    ? PERPS_VENUE_META.filter((v) => {
        // Only show Solana-native venues by default plus any omnichain venue explicitly enabled by server.
        if (!v.kind.startsWith("Solana-native") && !perpsById.has(v.id)) return false;
        if (!matchesVenueQuery(v, query)) return false;
        if (!liveOnly) return true;
        return perpsById.get(v.id)?.ok === true;
      })
    : [];

  if (perps.length === 0) return null;

  return (
    <section className={styles["section"]} aria-labelledby="perps-venues-heading">
      <div className={styles["catHead"]}>
        <h2 id="perps-venues-heading">
          Solana Perps venues <span className={styles["count"]}>{perps.length}</span>
        </h2>
        <p>Live cross-venue perpetual markets, L2 orderbooks, and margin comparison</p>
      </div>
      {view === "list" ? (
        <div className={styles["list"]}>
          <ProviderListHeader venueLabel="Venue" />
          <ul className={styles["listRows"]}>
            {perps.map((venue, idx) => {
              const live = perpsById.get(venue.id);
              const cls = live === undefined ? "statusMuted" : live.ok ? "statusUp" : "statusMuted";
              const statusText =
                live === undefined ? "Checking…" : live.ok ? `${live.count} live` : "Offline";
              return (
                <li key={venue.id}>
                  <Link href="/perps" className={styles["listRow"]}>
                    <span className={styles["listRank"]}>{idx + 1}</span>
                    <span className={styles["listIdentity"]}>
                      <PerpsVenueLogo venue={venue.id} label={venue.name} size={32} />
                      <span className={styles["listNameBlock"]}>
                        <span className={styles["listName"]}>{venue.name}</span>
                        <span className={styles["listKind"]}>{venue.kind}</span>
                      </span>
                    </span>
                    <span className={styles["listSummary"]}>{venue.summary}</span>
                    <span className={styles["listRight"]}>
                      <span className={cx(styles["status"], styles[cls])}>{statusText}</span>
                      <span className={styles["listChev"]} aria-hidden="true">
                        ›
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <ul className={styles["cards"]}>
          {perps.map((venue) => {
            const live = perpsById.get(venue.id);
            const cls = live === undefined ? "statusMuted" : live.ok ? "statusUp" : "statusMuted";
            const statusText =
              live === undefined ? "Checking…" : live.ok ? `${live.count} live` : "Offline";
            return (
              <li key={venue.id}>
                <Link href="/perps" className={styles["card"]}>
                  <span className={styles["cardHead"]}>
                    <PerpsVenueLogo venue={venue.id} label={venue.name} size={40} />
                    <span className={styles["cardName"]}>{venue.name}</span>
                    <span className={cx(styles["status"], styles[cls])}>{statusText}</span>
                  </span>
                  <span className={styles["about"]}>{venue.summary}</span>
                  <span className={styles["cardFoot"]}>
                    <span>{venue.kind}</span>
                    <span className={styles["go"]} aria-hidden="true">
                      <ArrowIcon />
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
