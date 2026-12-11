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
  formatUsd,
  marketPulse,
  type TokenMarketData,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import {
  CATEGORY_PAGES,
  type CategoryPageDef,
  type CategorySortKey,
  categoryHref,
  filterCategoryTokens,
  sortCategoryTokens,
} from "./category-slugs";
import styles from "./pages.module.css";
import { StarButton, TokenCard } from "./TokenCard";

type ViewMode = "grid" | "list";

export interface CategoryViewProps {
  readonly category: CategoryPageDef;
  readonly initialMarket?: readonly TokenMarketData[];
}

export function CategoryView({ category, initialMarket }: CategoryViewProps) {
  const [sortBy, setSortBy] = useState<CategorySortKey>(category.defaultSort);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  const bookmarks = useBookmarks();
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const marketRows = market.data?.tokens ?? initialMarket;

  const allTokens = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const matching = useMemo(() => filterCategoryTokens(category, allTokens), [category, allTokens]);
  const sorted = useMemo(() => sortCategoryTokens(matching, sortBy), [matching, sortBy]);

  const pulse = useMemo(() => marketPulse(matching), [matching]);
  const categoryMove = useMemo(() => {
    if (category.kind === "category" && category.categoryId !== undefined) {
      return categoryIndex(allTokens, category.categoryId).change24h;
    }
    return pulse.weightedChange24h;
  }, [allTokens, category, pulse.weightedChange24h]);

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

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>Tokens</dt>
          <dd className={styles["statValue"]}>{matching.length}</dd>
          <dd className={styles["statNote"]}>Reviewed Solana listings</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Combined market cap</dt>
          <dd className={styles["statValue"]}>{formatCompact(pulse.totalMarketCap)}</dd>
          <dd className={styles["statNote"]}>Sum of priced tokens</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>24h volume</dt>
          <dd className={styles["statValue"]}>{formatCompact(pulse.totalVolume24h)}</dd>
          <dd className={styles["statNote"]}>Spot turnover across venues</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>24h category move</dt>
          <dd className={styles["statValue"]}>
            <ChangeBadge value={categoryMove} variant="arrow" />
          </dd>
          <dd className={styles["statNote"]}>Market-cap weighted 24h change</dd>
        </div>
      </dl>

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
            <span>Sort</span>
            <select
              className={styles["select"]}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CategorySortKey)}
            >
              <option value="marketCap">Market cap</option>
              <option value="volume">24h volume</option>
              <option value="change24h">24h change</option>
              <option value="price">Price</option>
              <option value="name">Name</option>
            </select>
          </label>

          <fieldset className={styles["segmented"]} aria-label="Layout">
            <button
              type="button"
              className={cx(styles["segBtn"], viewMode === "grid" && styles["segBtnActive"])}
              aria-pressed={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
            >
              Grid
            </button>
            <button
              type="button"
              className={cx(styles["segBtn"], viewMode === "list" && styles["segBtnActive"])}
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
            >
              List
            </button>
          </fieldset>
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
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col" className={styles["num"]}>
                  Price
                </th>
                <th scope="col" className={styles["num"]}>
                  24h
                </th>
                <th scope="col" className={styles["num"]}>
                  7d
                </th>
                <th scope="col" className={styles["num"]}>
                  24h Volume
                </th>
                <th scope="col" className={styles["num"]}>
                  Market Cap
                </th>
                <th scope="col" className={styles["num"]}>
                  Trend
                </th>
                <th scope="col" className={styles["num"]}>
                  Watch
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((token) => (
                <tr key={token.mint}>
                  <td>
                    <Link href={tokenPath(token.symbol)} className={styles["tokenCell"]}>
                      <TokenLogo
                        url={token.logoUrl}
                        mint={token.mint}
                        symbol={token.symbol}
                        size={24}
                      />
                      <span className={styles["tokenCellText"]}>
                        <span className={styles["tokenName"]}>{token.name}</span>
                        <span className={styles["tokenSub"]}>{token.symbol}</span>
                      </span>
                    </Link>
                  </td>
                  <td className={styles["num"]}>{formatUsd(token.priceUsd)}</td>
                  <td className={styles["num"]}>
                    <ChangeBadge value={token.change24hPct} variant="arrow" />
                  </td>
                  <td className={styles["num"]}>
                    <ChangeBadge value={token.change7dPct} variant="arrow" />
                  </td>
                  <td className={styles["num"]}>{formatCompact(token.volume24hUsd)}</td>
                  <td className={styles["num"]}>{formatCompact(token.marketCapUsd)}</td>
                  <td className={cx(styles["num"], styles["sparkCell"])}>
                    <DotSpark
                      values={token.sparkline24h ?? token.sparkline7d}
                      change={token.change24hPct}
                      size="mini"
                      label={`${token.symbol} 24h trend`}
                    />
                  </td>
                  <td className={styles["num"]}>
                    <StarButton
                      symbol={token.symbol}
                      saved={bookmarks.has(token.mint)}
                      onToggle={() => bookmarks.toggle(token.mint)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className={styles["footNote"]}>
        Market prices, volumes, and sparklines: CoinGecko API. Missing figures appear as —.
      </p>
    </article>
  );
}
