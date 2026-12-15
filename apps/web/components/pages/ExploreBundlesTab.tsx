"use client";

import { useEffect, useMemo, useState } from "react";
import { type EnrichedToken, TOKEN_CATEGORIES } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { basketChange } from "../home/extras/BundleCards";
import type { ExploreSort } from "../home/MarketTools";
import { CategoryBundleCard } from "./CategoryBundleCard";
import { pickCategoryBundle, pickMag7Bundle } from "./category-slugs";
import styles from "./ExplorePage.module.css";
import { ExploreToolbar } from "./ExploreToolbar";

export interface ExploreBundlesTabProps {
  readonly tokens: readonly EnrichedToken[];
  readonly initialFilter?: string;
  readonly verifiedOnly: boolean;
  readonly onVerifiedOnly: (next: boolean) => void;
}

interface BundleEntry {
  readonly id: string;
  readonly filterLabel: string;
  readonly anchor: string;
  readonly title: string;
  readonly about: string;
  readonly tokens: readonly EnrichedToken[];
  readonly totalMcap: number;
  readonly totalVol: number;
  readonly avgChange: number | null;
}

function sumMetric(
  tokens: readonly EnrichedToken[],
  pick: (t: EnrichedToken) => number | null,
): number {
  let total = 0;
  for (const t of tokens) {
    const val = pick(t);
    if (val !== null && Number.isFinite(val)) total += val;
  }
  return total;
}

function sortBundles(items: readonly BundleEntry[], sort: ExploreSort): BundleEntry[] {
  const copy = [...items];
  if (sort === "name") return copy.sort((a, b) => a.title.localeCompare(b.title));
  if (sort === "volume") return copy.sort((a, b) => b.totalVol - a.totalVol);
  if (sort === "gainers") {
    return copy.sort((a, b) => (b.avgChange ?? -Infinity) - (a.avgChange ?? -Infinity));
  }
  if (sort === "losers") {
    return copy.sort((a, b) => (a.avgChange ?? Infinity) - (b.avgChange ?? Infinity));
  }
  return copy;
}

/** Dedicated Bundles tab on `/explore`, sharing ExploreToolbar's exact sticky category bar & spacing. */
export function ExploreBundlesTab({
  tokens,
  initialFilter = "all",
  verifiedOnly,
  onVerifiedOnly,
}: ExploreBundlesTabProps) {
  const pool = useMemo(
    () => (verifiedOnly ? tokens.filter((t) => t.verified !== false) : tokens),
    [tokens, verifiedOnly],
  );

  const bundles = useMemo<readonly BundleEntry[]>(() => {
    const out: BundleEntry[] = [];
    const mag7 = pickMag7Bundle(pool);
    if (mag7.length >= 2) {
      out.push({
        id: "mag7",
        filterLabel: "Mag 7",
        anchor: "bundle-mag7",
        title: "Mag 7 bundle",
        about:
          "Equal parts of Apple, Microsoft, Alphabet, Amazon, NVIDIA, Meta, and Tesla as Solana xStocks.",
        tokens: mag7,
        totalMcap: sumMetric(mag7, (t) => t.marketCapUsd),
        totalVol: sumMetric(mag7, (t) => t.volume24hUsd),
        avgChange: basketChange(mag7),
      });
    }
    for (const cat of TOKEN_CATEGORIES) {
      if (cat.id === "stable") continue;
      const members = pickCategoryBundle(pool.filter((t) => t.category === cat.id));
      if (members.length < 2) continue;
      out.push({
        id: cat.id,
        filterLabel: cat.label,
        anchor: `bundle-${cat.id}`,
        title: `${cat.label} bundle`,
        about: `Equal parts of the ${members.length} largest ${cat.label} tokens by market cap, compared side by side or swapped via best-offer routing.`,
        tokens: members,
        totalMcap: sumMetric(members, (t) => t.marketCapUsd),
        totalVol: sumMetric(members, (t) => t.volume24hUsd),
        avgChange: basketChange(members),
      });
    }
    return out;
  }, [pool]);

  const categories = useMemo(
    () => [
      { id: "all", label: "All" },
      ...bundles.map((b) => ({ id: b.id, label: b.filterLabel })),
    ],
    [bundles],
  );

  const [filter, setFilter] = useState<string>(() =>
    initialFilter !== "all" && bundles.some((b) => b.id === initialFilter) ? initialFilter : "all",
  );
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ExploreSort>("mcap");
  const [view, setView] = useState<"grid" | "list">("grid");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash.replace(/^#/, "");
    if (hash === "") return;
    const el = document.getElementById(hash);
    if (el !== null) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = bundles.filter((b) => {
      if (filter !== "all" && b.id !== filter) return false;
      if (q === "") return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.about.toLowerCase().includes(q) ||
        b.tokens.some((t) => t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
      );
    });
    return sortBundles(filtered, sort);
  }, [bundles, filter, query, sort]);

  return (
    <>
      <ExploreToolbar
        category={filter}
        categories={categories}
        categoriesLabel="Filter bundles"
        query={query}
        activeSort={sort}
        view={view}
        verifiedOnly={verifiedOnly}
        onSelectCategory={setFilter}
        onQuery={setQuery}
        onSort={setSort}
        onView={setView}
        onVerifiedOnly={onVerifiedOnly}
      />

      <section className={styles["bundleSection"]} aria-label="Token bundles">
        {shown.length === 0 ? (
          <div className={styles["empty"]}>
            {query.trim() !== ""
              ? "No bundle matches your search. Try another token or category."
              : "No token bundles available right now."}
          </div>
        ) : (
          <div className={cx(styles["bundleList"], view === "grid" && styles["bundleGrid"])}>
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
    </>
  );
}
