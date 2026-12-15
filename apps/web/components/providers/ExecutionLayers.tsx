"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { DIRECT_SOLANA_AMMS, type DirectAmmInfo } from "../../lib/providers/direct-amms";
import { PERPS_VENUE_META } from "../../lib/providers/perps-meta";
import { cx } from "../../lib/ui/cx";
import type { PerpsVenueStatus } from "../markets/types";
import { PerpsVenueLogo, ProviderLogo } from "../ui/ProviderLogo";
import { ProviderListHeader } from "./ProviderCard";
import type { ProvidersViewMode } from "./ProvidersToolbar";
import styles from "./providers.module.css";

export { DIRECT_SOLANA_AMMS, PERPS_VENUE_META };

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

function AmmLink({
  amm,
  className,
  children,
}: {
  readonly amm: DirectAmmInfo;
  readonly className: string | undefined;
  readonly children: ReactNode;
}) {
  if (amm.external) {
    return (
      <a href={amm.href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link href={amm.href} className={className}>
      {children}
    </Link>
  );
}

function AmmLogo({ amm, size }: { readonly amm: DirectAmmInfo; readonly size: 32 | 40 }) {
  if (amm.logoProvider !== undefined) {
    return <ProviderLogo provider={amm.logoProvider} label={amm.name} size={size} />;
  }
  if (amm.logoVenue !== undefined) {
    return <PerpsVenueLogo venue={amm.logoVenue} label={amm.name} size={size} />;
  }
  return null;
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

/** Layers 2 & 3 of the `/providers` hub: Direct On-Chain Solana AMMs + 8 Live Perps Venues. */
export function ExecutionLayers({
  perpsVenues,
  showDirect = true,
  showPerps = true,
  query = "",
  liveOnly = false,
  view = "grid",
}: {
  readonly perpsVenues: readonly PerpsVenueStatus[] | null;
  readonly showDirect?: boolean;
  readonly showPerps?: boolean;
  readonly query?: string;
  readonly liveOnly?: boolean;
  readonly view?: ProvidersViewMode;
}) {
  const perpsById = new Map((perpsVenues ?? []).map((v) => [v.venue, v]));
  const amms = showDirect ? DIRECT_SOLANA_AMMS.filter((a) => matchesVenueQuery(a, query)) : [];
  const perps = showPerps
    ? PERPS_VENUE_META.filter((v) => {
        if (!matchesVenueQuery(v, query)) return false;
        if (!liveOnly) return true;
        return perpsById.get(v.id)?.ok === true;
      })
    : [];

  return (
    <>
      {amms.length > 0 ? (
        <section className={styles["section"]} aria-labelledby="direct-amms-heading">
          <div className={styles["catHead"]}>
            <h2 id="direct-amms-heading">
              Direct on-chain Solana AMMs <span className={styles["count"]}>{amms.length}</span>
            </h2>
            <p>Native Solana liquidity pools &amp; orderbooks accessed through direct routing</p>
          </div>
          {view === "list" ? (
            <div className={styles["list"]}>
              <ProviderListHeader venueLabel="Protocol" />
              <ul className={styles["listRows"]}>
                {amms.map((amm, idx) => (
                  <li key={amm.id}>
                    <AmmLink amm={amm} className={styles["listRow"]}>
                      <span className={styles["listRank"]}>{idx + 1}</span>
                      <span className={styles["listIdentity"]}>
                        <AmmLogo amm={amm} size={32} />
                        <span className={styles["listNameBlock"]}>
                          <span className={styles["listName"]}>{amm.name}</span>
                          <span className={styles["listKind"]}>{amm.kind}</span>
                        </span>
                      </span>
                      <span className={styles["listSummary"]}>{amm.summary}</span>
                      <span className={styles["listRight"]}>
                        <span className={cx(styles["status"], styles["statusUp"])}>On-chain</span>
                        <span className={styles["listChev"]} aria-hidden="true">
                          ›
                        </span>
                      </span>
                    </AmmLink>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <ul className={styles["cards"]}>
              {amms.map((amm) => (
                <li key={amm.id}>
                  <AmmLink amm={amm} className={styles["card"]}>
                    <span className={styles["cardHead"]}>
                      <AmmLogo amm={amm} size={40} />
                      <span className={styles["cardName"]}>{amm.name}</span>
                      <span className={cx(styles["status"], styles["statusUp"])}>On-chain</span>
                    </span>
                    <span className={styles["about"]}>{amm.summary}</span>
                    <span className={styles["cardFoot"]}>
                      <span>{amm.kind}</span>
                      <span className={styles["go"]} aria-hidden="true">
                        <ArrowIcon />
                      </span>
                    </span>
                  </AmmLink>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {perps.length > 0 ? (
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
                  const cls =
                    live === undefined ? "statusMuted" : live.ok ? "statusUp" : "statusWarn";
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
                const cls =
                  live === undefined ? "statusMuted" : live.ok ? "statusUp" : "statusWarn";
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
      ) : null}
    </>
  );
}
