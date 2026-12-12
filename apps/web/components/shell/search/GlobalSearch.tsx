"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { usePathname, useRouter } from "next/navigation";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useResource } from "../../../lib/api/useResource";
import { type EnrichedToken, enrichTokens } from "../../../lib/market/catalog";
import { PROVIDER_PROFILES, type ProviderProfile } from "../../../lib/providers/catalog";
import { pushRecent, recordVisitedTokenPath } from "./recent";
import styles from "./Search.module.css";
import { SearchBrowse } from "./SearchBrowse";
import { SearchResults, visibleResultGroups } from "./SearchResults";
import { SearchShortcut } from "./SearchShortcut";
import { type SearchableToken, type SearchResultItem, searchCatalog } from "./search-index";
import {
  loadSearchUniverse,
  mergeUniverseTokens,
  type UniverseSearchToken,
} from "./universe-cache";

const DEFAULT_ENRICHED = enrichTokens(REVIEWED_TOKENS);

function toBrowseTokens(tokens: readonly SearchableToken[]): readonly EnrichedToken[] {
  const enriched = tokens.filter((t): t is EnrichedToken => "category" in t && "sparkline24h" in t);
  return enriched.length > 0 ? enriched : DEFAULT_ENRICHED;
}

export interface GlobalSearchProps {
  readonly tokens?: readonly SearchableToken[];
  readonly providers?: readonly ProviderProfile[];
  readonly placeholder?: string;
  readonly initialOpen?: boolean;
  readonly initialQuery?: string;
}

export interface GlobalSearchViewProps extends GlobalSearchProps {
  readonly browseTokens?: readonly EnrichedToken[];
  readonly onNavigate?: (href: string) => void;
  readonly onOpen?: () => void;
}

/**
 * Pure presentational navbar search field + wide centered dropdown:
 * - Focused & empty: Hot/Trending `<TokenCard>` strip, Recently searched & viewed, and keys.
 * - Typed query: Same wide frame with live token rows, provider/category/page matches,
 *   wallet address audit action, "See all results" submit button, and keyboard hints.
 */
export function GlobalSearchView({
  tokens = DEFAULT_ENRICHED,
  browseTokens,
  providers = PROVIDER_PROFILES,
  placeholder = "Search tokens",
  initialOpen = false,
  initialQuery = "",
  onNavigate,
  onOpen,
}: GlobalSearchViewProps) {
  const reactId = useId();
  const inputId = `global-search-${reactId}`;
  const listboxId = `global-search-list-${reactId}`;
  const browseId = `global-search-browse-${reactId}`;
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(initialOpen);
  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(-1);

  const openDropdown = () => {
    setOpen(true);
    onOpen?.();
  };
  const enrichedBrowse = useMemo(
    () => browseTokens ?? toBrowseTokens(tokens),
    [browseTokens, tokens],
  );
  const result = useMemo(() => searchCatalog(query, tokens, providers), [query, tokens, providers]);
  const visibleItems = useMemo(() => visibleResultGroups(result).items, [result]);

  const trimmed = result.query;
  const showing = open && trimmed !== "";
  const browsing = open && trimmed === "";

  const boundedIndex =
    !showing || visibleItems.length === 0
      ? -1
      : activeIndex >= visibleItems.length
        ? -1
        : activeIndex;
  const activeItem = boundedIndex >= 0 ? (visibleItems[boundedIndex] ?? null) : null;

  const close = () => {
    setOpen(false);
    setActiveIndex(-1);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  const selectItem = (item: SearchResultItem) => {
    if (item.token) pushRecent("searched", item.token.mint);
    setQuery("");
    close();
  };

  const navigateItem = (item: SearchResultItem) => {
    selectItem(item);
    onNavigate?.(item.href);
  };

  const onHoverItem = (id: string) => {
    const idx = visibleItems.findIndex((item) => item.id === id);
    if (idx >= 0) setActiveIndex(idx);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (trimmed === "") return;
    if (activeItem !== null) {
      navigateItem(activeItem);
      return;
    }
    const target = `/?q=${encodeURIComponent(trimmed)}`;
    close();
    onNavigate?.(target);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      if (open) event.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
      inputRef.current?.blur();
      return;
    }
    if (event.key === "Enter") {
      if (activeItem !== null) {
        event.preventDefault();
        navigateItem(activeItem);
      }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (!showing || visibleItems.length === 0) return;
    event.preventDefault();
    setOpen(true);
    const n = visibleItems.length;
    setActiveIndex((prev) => {
      const next = event.key === "ArrowDown" ? prev + 1 : prev - 1;
      return next >= n ? -1 : next < -1 ? n - 1 : next;
    });
  };

  return (
    <form
      ref={formRef}
      action="/"
      method="get"
      className={styles["wrap"]}
      onSubmit={onSubmit}
      onBlur={(event) => {
        if (!formRef.current?.contains(event.relatedTarget)) {
          setOpen(false);
          setActiveIndex(-1);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.target !== inputRef.current && open) {
          event.preventDefault();
          setOpen(false);
          inputRef.current?.focus();
        }
      }}
    >
      <label className={styles["pill"]} htmlFor={inputId}>
        <svg
          className={styles["icon"]}
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span className={styles["srOnly"]}>Search tokens</span>
        <input
          id={inputId}
          ref={inputRef}
          name="q"
          type="search"
          role="combobox"
          className={styles["input"]}
          value={query}
          placeholder={placeholder}
          maxLength={64}
          autoComplete="off"
          spellCheck={false}
          aria-expanded={open}
          aria-controls={showing ? listboxId : browseId}
          aria-autocomplete="list"
          aria-activedescendant={activeItem ? activeItem.id : undefined}
          aria-keyshortcuts="/ Control+K Meta+K"
          onFocus={openDropdown}
          onClick={openDropdown}
          onChange={(event) => {
            setQuery(event.target.value.slice(0, 64));
            setActiveIndex(-1);
            openDropdown();
          }}
          onKeyDown={onKeyDown}
        />
        {query !== "" ? (
          <button
            type="button"
            className={styles["clearBtn"]}
            aria-label="Clear search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setQuery("");
              setActiveIndex(-1);
              inputRef.current?.focus();
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        ) : (
          <SearchShortcut inputId={inputId} onActivate={openDropdown} />
        )}
      </label>

      {showing ? (
        <SearchResults
          id={listboxId}
          result={result}
          activeId={activeItem?.id ?? null}
          onSelect={selectItem}
          onHover={onHoverItem}
        />
      ) : null}

      {browsing ? <SearchBrowse id={browseId} tokens={enrichedBrowse} onPick={close} /> : null}
    </form>
  );
}

/** App Router + live /api/v1/market & lazy /api/v1/tokens/universe connected GlobalSearch. */
export function GlobalSearch(props: GlobalSearchProps) {
  const router = useRouter();
  const pathname = usePathname();
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const [universe, setUniverse] = useState<readonly UniverseSearchToken[] | null>(null);

  const enriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, market.data?.tokens), [market.data]);
  const searchTokens = useMemo(
    () => mergeUniverseTokens(props.tokens ?? enriched, universe),
    [props.tokens, enriched, universe],
  );

  const handleOpen = useCallback(() => {
    void loadSearchUniverse().then((data) => {
      if (data) setUniverse(data);
    });
  }, []);

  useEffect(() => {
    recordVisitedTokenPath(pathname);
  }, [pathname]);

  return (
    <GlobalSearchView
      key={pathname ?? "/"}
      {...props}
      tokens={searchTokens}
      browseTokens={enriched}
      onOpen={handleOpen}
      onNavigate={(href) => router.push(href)}
    />
  );
}
