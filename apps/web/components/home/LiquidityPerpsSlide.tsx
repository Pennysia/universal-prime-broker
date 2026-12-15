"use client";

import type { ProviderView } from "@upb/core/contract/meta";
import Link from "next/link";
import { PROVIDER_PROFILES, providerPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import { CardFrame, StatTiles } from "./HeroCards";
import cardStyles from "./HeroCards.module.css";

const VENUE_STATS = [
  ["Spot providers", `${PROVIDER_PROFILES.length}`],
  ["Direct AMMs", "22"],
  ["Perps venues", "8"],
] as const;

/** Slide 5 overview showing all spot sources (including 22 direct AMMs) and 8 perps venues. */
export function LiquidityPerpsSlide({
  providers,
}: {
  readonly providers: readonly ProviderView[] | null;
}) {
  const enabledMap = providers ? new Map(providers.map((p) => [p.id, p.enabled])) : null;
  const active = providers ? providers.filter((p) => p.enabled).length : null;
  const total = PROVIDER_PROFILES.length;
  return (
    <CardFrame
      id="hcard-sources"
      title="Liquidity & Perps"
      tag="Live"
      note={`${total} spot sources (incl. 22 direct Solana AMMs) & 8 perps venues.`}
      cta={["/explore?tab=providers", "All providers →"]}
      big={active !== null ? `${active}/${total}` : `${total} Spot`}
      sub={
        active !== null
          ? "active spot sources · 22 direct AMMs · 8 perps venues"
          : "spot providers · 22 direct AMMs · 8 perps venues"
      }
    >
      <ul className={cardStyles["providerGrid"]} aria-label="Integrated liquidity sources">
        {PROVIDER_PROFILES.map((p) => (
          <li key={p.id}>
            <Link
              href={providerPath(p.id)}
              className={cx(
                cardStyles["providerChip"],
                enabledMap?.get(p.id) === false && cardStyles["providerOff"],
              )}
              prefetch={false}
            >
              <ProviderLogo provider={p.id} label={p.name} size={20} />
              <span>{p.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <StatTiles items={VENUE_STATS} />
    </CardFrame>
  );
}
