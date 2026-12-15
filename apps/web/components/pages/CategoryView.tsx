"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import {
  categoryIndex,
  enrichTokens,
  formatCompact,
  marketPulse,
  type TokenMarketData,
} from "../../lib/market/catalog";
import { usePerpsEnrichedTokens } from "../../lib/perps/token-perps";
import { cx } from "../../lib/ui/cx";
import { ChangeBadge } from "../visuals/Change";
import { CategoryBundleCard } from "./CategoryBundleCard";
import {
  CATEGORY_PAGES,
  type CategoryPageDef,
  type CategorySortKey,
  categoryHref,
  filterCategoryTokens,
  pickCategoryBundle,
  pickMag7Bundle,
  sortCategoryTokens,
} from "./category-slugs";
import { downloadTokensCsv } from "./csv-export";
import styles from "./pages.module.css";
import { TokenCard } from "./TokenCard";
import { LayoutToggle, TokenTableList, type ViewMode } from "./TokenTableList";

export interface CategoryViewProps {
  readonly category: CategoryPageDef;
  readonly initialMarket?: readonly TokenMarketData[];
}

export function CategoryView({ category, initialMarket }: CategoryViewProps) {
  const [sortBy, setSortBy] = useState<CategorySortKey>(category.defaultSort);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  const bookmarks = useBookmarks();
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const marketRows = market.data?.tokens ?? initialMarket;
  const activeProviders = useMemo(
    () => (meta.data ? meta.data.providers.filter((p) => p.enabled).map((p) => p.id) : null),
    [meta.data],
  );

  const allTokens = usePerpsEnrichedTokens(
    useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]),
  );
  const matching = useMemo(() => filterCategoryTokens(category, allTokens), [category, allTokens]);
  const sorted = useMemo(() => sortCategoryTokens(matching, sortBy), [matching, sortBy]);

  const pulse = useMemo(() => marketPulse(matching), [matching]);
  const isStable = category.categoryId === "stable";
  const categoryMove = useMemo(() => {
    if (isStable) return null;
    if (category.kind === "category" && category.categoryId !== undefined) {
      return categoryIndex(allTokens, category.categoryId).change24h;
    }
    return pulse.weightedChange24h;
  }, [allTokens, category, isStable, pulse.weightedChange24h]);

  const bundleTokens = useMemo(
    () => (category.kind === "category" && !isStable ? pickCategoryBundle(matching) : []),
    [category.kind, isStable, matching],
  );
  const mag7Tokens = useMemo(
    () => (category.categoryId === "stock" ? pickMag7Bundle(matching) : []),
    [category.categoryId, matching],
  );

  return (
    <article className={styles["page"]}>
      <nav aria-label="Breadcrumb" className={styles["crumbs"]}>
        <Link href="/">Store</Link>
        <span aria-hidden="true">/</span>
        <span className={styles["crumbCurrent"]} aria-current="page">
          {category.label}
        </span>
      </nav>

      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <div className={styles["titleRow"]}>
            <h1>{category.label}</h1>
            <span className={styles["countPill"]}>
              {matching.length} {matching.length === 1 ? "token" : "tokens"}
            </span>
          </div>
          <p className={styles["lede"]}>{category.about}</p>
        </div>
        <div className={styles["headerActions"]}>
          <Link href="/compare" className={styles["ghostLink"]}>
            Compare tokens
          </Link>
        </div>
      </header>

      <dl className={styles["stats4"]} aria-label="Category figures">
        <div className={styles["stat"]}>
          <dt>Combined market cap</dt>
          <dd className={styles["statValue"]}>{formatCompact(pulse.totalMarketCap)}</dd>
          <dd className={styles["statNote"]}>
            {isStable ? "Listed stablecoins (by supply)" : "Sum of priced tokens"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>24h volume</dt>
          <dd className={styles["statValue"]}>{formatCompact(pulse.totalVolume24h)}</dd>
          <dd className={styles["statNote"]}>Spot turnover across venues</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>24h category move</dt>
          <dd className={styles["statValue"]}>
            {isStable ? "—" : <ChangeBadge value={categoryMove} variant="arrow" />}
          </dd>
          <dd className={styles["statNote"]}>
            {isStable ? (
              "Fiat-pegged settlement assets"
            ) : pulse.upCount + pulse.downCount > 0 ? (
              <>
                <span className={styles["upText"]}>{pulse.upCount} up</span>
                {" / "}
                <span className={styles["downText"]}>{pulse.downCount} down</span>
              </>
            ) : (
              "Market-cap weighted 24h change"
            )}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Listed tokens</dt>
          <dd className={styles["statValue"]}>{matching.length}</dd>
          <dd className={styles["statNote"]}>Verified, reviewed by Pennysia</dd>
        </div>
      </dl>

      {mag7Tokens.length >= 2 ? (
        <CategoryBundleCard
          anchor="bundle-mag7"
          title="Mag 7 bundle"
          about="Equal parts of Apple, Microsoft, Alphabet, Amazon, NVIDIA, Meta, and Tesla as Solana xStocks."
          tokens={mag7Tokens}
        />
      ) : null}

      {bundleTokens.length >= 2 ? (
        <CategoryBundleCard
          anchor="bundle"
          title={`${category.label} bundle`}
          about={`Equal parts of the ${bundleTokens.length} largest ${category.label} tokens by market cap, compared side by side or swapped via best-offer routing.`}
          tokens={bundleTokens}
        />
      ) : null}

      <div className={styles["toolbar"]}>
        <nav className={styles["pillNav"]} aria-label="Categories">
          {CATEGORY_PAGES.map((item) => {
            const active = item.slug === category.slug;
            return (
              <Link
                key={item.slug}
                href={categoryHref(item.slug)}
                className={cx(styles["pillLink"], active && styles["pillLinkActive"])}
                aria-current={active ? "page" : undefined}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className={styles["controls"]}>
          <label className={styles["sortLabel"]}>
            <span className={styles["srOnly"]}>Sort tokens</span>
            <select
              className={styles["select"]}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CategorySortKey)}
              aria-label="Sort tokens"
            >
              <option value="marketCap">Market cap</option>
              <option value="volume">24h volume</option>
              <option value="change24h">24h change</option>
              <option value="price">Price</option>
              <option value="name">Name</option>
            </select>
          </label>

          <button
            type="button"
            className={styles["ghostBtn"]}
            disabled={sorted.length === 0}
            onClick={() => downloadTokensCsv(sorted, category.slug)}
          >
            Export CSV
          </button>

          <LayoutToggle value={viewMode} onChange={setViewMode} />
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className={styles["emptyPanel"]}>
          <p className={styles["emptyBody"]}>No reviewed tokens match this category right now.</p>
        </div>
      ) : viewMode === "grid" ? (
        <ul className={styles["cardGrid"]}>
          {sorted.map((token) => (
            <li key={token.mint}>
              <TokenCard
                token={token}
                saved={bookmarks.has(token.mint)}
                onToggleBookmark={(mint) => bookmarks.toggle(mint)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <TokenTableList
          tokens={sorted}
          isSaved={(mint) => bookmarks.has(mint)}
          onToggleBookmark={(mint) => bookmarks.toggle(mint)}
          activeProviders={activeProviders}
        />
      )}

      <p className={styles["footNote"]}>
        Market prices, volumes, and sparklines: CoinGecko API. Missing figures appear as —.{" "}
        <Link href="/methodology">Methodology</Link>
      </p>
    </article>
  );
}
