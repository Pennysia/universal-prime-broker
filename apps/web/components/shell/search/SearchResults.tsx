"use client";

import styles from "./Search.module.css";
import { SearchKeys } from "./SearchKeys";
import type { SearchCatalogResult, SearchResultItem } from "./search-index";
import { SearchResultRow, TokenSuggestions } from "./TokenSuggestions";

export interface SearchResultsProps {
  readonly id: string;
  readonly result: SearchCatalogResult;
  readonly poolItems?: readonly SearchResultItem[];
  readonly poolLoading?: boolean;
  readonly verifiedMints?: ReadonlySet<string>;
  readonly activeId: string | null;
  readonly onSelect: (item: SearchResultItem) => void;
  readonly onHover: (id: string) => void;
}

/** Visible option list matching rendered sections (secondary groups capped to 2 when tokens match). */
export function visibleResultGroups(
  result: SearchCatalogResult,
  poolItems: readonly SearchResultItem[] = [],
) {
  const secondaryLimit = result.tokens.length > 0 ? 2 : 4;
  const providers = result.providers.slice(0, secondaryLimit);
  const categories = result.categories.slice(0, secondaryLimit);
  const routes = result.routes.slice(0, secondaryLimit);
  const items: SearchResultItem[] = [
    ...(result.walletAction ? [result.walletAction] : []),
    ...(result.mintAction ? [result.mintAction] : []),
    ...result.tokens,
    ...poolItems,
    ...providers,
    ...categories,
    ...routes,
  ];
  return { providers, categories, routes, items };
}

/** Typed-query search dropdown keeping the same wide centered frame as SearchBrowse. */
export function SearchResults({
  id,
  result,
  poolItems = [],
  poolLoading = false,
  verifiedMints,
  activeId,
  onSelect,
  onHover,
}: SearchResultsProps) {
  const trimmed = result.query;
  const { providers, categories, routes } = visibleResultGroups(result, poolItems);
  const hasAny = result.items.length > 0 || poolItems.length > 0;

  return (
    <>
      <div className={styles["body"]}>
        <div id={id} role="listbox" aria-label="Search suggestions" className={styles["list"]}>
          {result.walletAction ? (
            <div className={styles["sec"]}>
              <p className={styles["secTitle"]}>Wallet</p>
              <SearchResultRow
                item={result.walletAction}
                active={activeId === result.walletAction.id}
                onSelect={onSelect}
                onHover={onHover}
              />
            </div>
          ) : null}

          {result.mintAction ? (
            <div className={styles["sec"]}>
              <p className={styles["secTitle"]}>Direct token mint</p>
              <SearchResultRow
                item={result.mintAction}
                active={activeId === result.mintAction.id}
                onSelect={onSelect}
                onHover={onHover}
              />
            </div>
          ) : null}

          <TokenSuggestions
            items={result.tokens}
            activeId={activeId}
            {...(verifiedMints ? { verifiedMints } : {})}
            onSelect={onSelect}
            onHover={onHover}
            heading={result.tokens.length === 0 ? "Tokens" : `Tokens (${result.tokens.length})`}
          />

          {poolItems.length > 0 || poolLoading ? (
            <div className={styles["sec"]}>
              <p className={styles["secTitle"]}>
                {poolItems.length > 0
                  ? `Solana pools (${poolItems.length})`
                  : "Searching Solana pools…"}
              </p>
              {poolItems.length > 0 ? (
                <div className={styles["list"]}>
                  {poolItems.map((item) => (
                    <SearchResultRow
                      key={item.id}
                      item={item}
                      active={activeId === item.id}
                      {...(verifiedMints ? { verifiedMints } : {})}
                      onSelect={onSelect}
                      onHover={onHover}
                    />
                  ))}
                </div>
              ) : (
                <p className={styles["poolSearching"]}>
                  Looking up unlisted Solana mints and pools…
                </p>
              )}
            </div>
          ) : null}

          {providers.length > 0 ? (
            <div className={styles["sec"]}>
              <p className={styles["secTitle"]}>Providers</p>
              {providers.map((item) => (
                <SearchResultRow
                  key={item.id}
                  item={item}
                  active={activeId === item.id}
                  onSelect={onSelect}
                  onHover={onHover}
                />
              ))}
            </div>
          ) : null}

          {categories.length > 0 ? (
            <div className={styles["sec"]}>
              <p className={styles["secTitle"]}>Categories</p>
              {categories.map((item) => (
                <SearchResultRow
                  key={item.id}
                  item={item}
                  active={activeId === item.id}
                  onSelect={onSelect}
                  onHover={onHover}
                />
              ))}
            </div>
          ) : null}

          {routes.length > 0 ? (
            <div className={styles["sec"]}>
              <p className={styles["secTitle"]}>Pages</p>
              {routes.map((item) => (
                <SearchResultRow
                  key={item.id}
                  item={item}
                  active={activeId === item.id}
                  onSelect={onSelect}
                  onHover={onHover}
                />
              ))}
            </div>
          ) : null}
        </div>

        {!hasAny && !poolLoading ? (
          <p className={styles["none"]}>
            No tokens, categories, providers, or routes match &ldquo;{trimmed}&rdquo;.
          </p>
        ) : null}
      </div>

      {hasAny ? (
        <button
          type="submit"
          className={styles["seeAll"]}
          onMouseDown={(event) => event.preventDefault()}
        >
          See all results for &ldquo;{trimmed}&rdquo;
        </button>
      ) : null}
      <SearchKeys />
    </>
  );
}
