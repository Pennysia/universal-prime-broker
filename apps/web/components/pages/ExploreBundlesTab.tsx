"use client";

import { useEffect, useMemo, useState } from "react";
import { type EnrichedToken, TOKEN_CATEGORIES } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { CategoryBundleCard } from "./CategoryBundleCard";
import { pickCategoryBundle, pickMag7Bundle } from "./category-slugs";
import styles from "./ExplorePage.module.css";

export interface ExploreBundlesTabProps {
  readonly tokens: readonly EnrichedToken[];
  readonly initialFilter?: string;
}

interface BundleEntry {
  readonly id: string;
  readonly filterLabel: string;
  readonly anchor: string;
  readonly title: string;
  readonly about: string;
  readonly tokens: readonly EnrichedToken[];
}

/** Dedicated Bundles tab on `/explore`: Mag 7 + equal-weight category baskets with one-checkout buy. */
export function ExploreBundlesTab({ tokens, initialFilter = "all" }: ExploreBundlesTabProps) {
  const bundles = useMemo<readonly BundleEntry[]>(() => {
    const out: BundleEntry[] = [];
    const mag7 = pickMag7Bundle(tokens);
    if (mag7.length >= 2) {
      out.push({
        id: "mag7",
        filterLabel: "Mag 7",
        anchor: "bundle-mag7",
        title: "Mag 7 bundle",
        about:
          "Equal parts of Apple, Microsoft, Alphabet, Amazon, NVIDIA, Meta, and Tesla as Solana xStocks.",
        tokens: mag7,
      });
    }
    for (const cat of TOKEN_CATEGORIES) {
      if (cat.id === "stable") continue;
      const members = pickCategoryBundle(tokens.filter((t) => t.category === cat.id));
      if (members.length < 2) continue;
      out.push({
        id: cat.id,
        filterLabel: cat.label,
        anchor: `bundle-${cat.id}`,
        title: `${cat.label} bundle`,
        about: `Equal parts of the ${members.length} largest ${cat.label} tokens by market cap, compared side by side or swapped via best-offer routing.`,
        tokens: members,
      });
    }
    return out;
  }, [tokens]);

  const [filter, setFilter] = useState<string>(() =>
    initialFilter !== "all" && bundles.some((b) => b.id === initialFilter) ? initialFilter : "all",
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash.replace(/^#/, "");
    if (hash === "") return;
    const el = document.getElementById(hash);
    if (el !== null) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const shown = filter === "all" ? bundles : bundles.filter((b) => b.id === filter);

  return (
    <section className={styles["tabPanel"]} aria-label="Token bundles">
      <fieldset className={styles["subFilters"]} aria-label="Filter bundles">
        <button
          type="button"
          className={cx(styles["catBtn"], filter === "all" && styles["catBtnActive"])}
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
        >
          All
        </button>
        {bundles.map((bundle) => (
          <button
            key={bundle.id}
            type="button"
            className={cx(styles["catBtn"], filter === bundle.id && styles["catBtnActive"])}
            aria-pressed={filter === bundle.id}
            onClick={() => setFilter(bundle.id)}
          >
            {bundle.filterLabel}
          </button>
        ))}
      </fieldset>

      {shown.length === 0 ? (
        <div className={styles["empty"]}>No token bundles available right now.</div>
      ) : (
        <div className={styles["bundleList"]}>
          {shown.map((bundle) => (
            <CategoryBundleCard
              key={bundle.id}
              anchor={bundle.anchor}
              title={bundle.title}
              about={bundle.about}
              tokens={bundle.tokens}
            />
          ))}
        </div>
      )}
    </section>
  );
}
