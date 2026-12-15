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
import { usePerpsEnrichedTokens } from "../../../lib/perps/token-perps";
import { PROVIDER_PROFILES, type ProviderProfile } from "../../../lib/providers/catalog";
import { usePresence } from "../../../lib/trade/use-popover";
import { cx } from "../../../lib/ui/cx";
import { pushRecent, recordVisitedTokenPath } from "./recent";
import styles from "./Search.module.css";
import { SearchBrowse } from "./SearchBrowse";
import { SearchInputBar } from "./SearchInputBar";
import { SearchResults, visibleResultGroups } from "./SearchResults";
import { loadSearchNewTokens, type SearchFeed, type SearchNewToken } from "./search-feeds";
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
  readonly initialFeed?: SearchFeed;
  readonly initialNewTokens?: readonly SearchNewToken[] | null;
}

export interface GlobalSearchViewProps extends GlobalSearchProps {
  readonly browseTokens?: readonly EnrichedToken[];
  readonly newTokens?: readonly SearchNewToken[] | null;
  readonly newTokensLoading?: boolean;
  readonly onLoadNewTokens?: () => void;
  readonly onNavigate?: (href: string) => void;
  readonly onOpen?: () => void;
}

/** Navbar search field + centered dropdown: 5-tab browse strip when empty, live results when typed. */
export function GlobalSearchView({
  tokens = DEFAULT_ENRICHED,
  browseTokens,
  providers = PROVIDER_PROFILES,
  placeholder = "Search tokens",
  initialOpen = false,
  initialQuery = "",
  initialFeed = "trending",
  initialNewTokens = null,
  newTokens,
  newTokensLoading = false,
  onLoadNewTokens,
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
  const presence = usePresence(open);
  const [mobileModal, setMobileModal] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(-1);

  const openDropdown = () => {
    setOpen(true);
    onOpen?.();
  };
  const openFromMobile = () => {
    setMobileModal(true);
    openDropdown();
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const enrichedBrowse = useMemo(
    () => browseTokens ?? toBrowseTokens(tokens),
    [browseTokens, tokens],
  );
  const result = useMemo(() => searchCatalog(query, tokens, providers), [query, tokens, providers]);
  const visibleItems = useMemo(() => visibleResultGroups(result).items, [result]);

  const trimmed = result.query;
  const showing = open && trimmed !== "";

  const activeItem =
    showing && activeIndex >= 0 && activeIndex < visibleItems.length
      ? (visibleItems[activeIndex] ?? null)
      : null;

  const close = () => {
    setOpen(false);
    setMobileModal(false);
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
    if (activeItem !== null) return navigateItem(activeItem);
    const target = `/?q=${encodeURIComponent(trimmed)}`;
    close();
    onNavigate?.(target);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      if (open) event.preventDefault();
      close();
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
      className={cx(styles["wrap"], presence.mounted && styles["wrapOpen"])}
      data-dropdown-mobile={presence.mounted ? "down" : undefined}
      data-state={presence.mounted ? presence.state : undefined}
      onSubmit={onSubmit}
      onBlur={(event) => {
        if (mobileModal) return;
        if (!formRef.current?.contains(event.relatedTarget)) {
          setOpen(false);
          setActiveIndex(-1);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.target !== inputRef.current && open) {
          event.preventDefault();
          close();
        }
      }}
    >
      <SearchInputBar
        inputId={inputId}
        inputRef={inputRef}
        query={query}
        placeholder={placeholder}
        open={open}
        controlsId={showing ? listboxId : browseId}
        activeDescendant={activeItem ? activeItem.id : undefined}
        onOpen={openDropdown}
        onOpenMobile={openFromMobile}
        onClose={close}
        onChangeQuery={(value) => {
          setQuery(value);
          setActiveIndex(-1);
          openDropdown();
        }}
        onClearQuery={() => {
          setQuery("");
          setActiveIndex(-1);
          inputRef.current?.focus();
        }}
        onKeyDown={onKeyDown}
      />

      {presence.mounted ? (
        <div
          id={trimmed === "" ? browseId : undefined}
          className={cx(styles["pop"], styles["browse"], trimmed !== "" && styles["results"])}
          data-dropdown="down"
          data-state={presence.state}
        >
          {trimmed !== "" ? (
            <SearchResults
              id={listboxId}
              result={result}
              activeId={activeItem?.id ?? null}
              onSelect={selectItem}
              onHover={onHoverItem}
            />
          ) : (
            <SearchBrowse
              tokens={enrichedBrowse}
              newTokens={newTokens ?? initialNewTokens}
              newTokensLoading={newTokensLoading}
              initialFeed={initialFeed}
              onSelectNewTab={onLoadNewTokens}
              onPick={close}
            />
          )}
        </div>
      ) : null}
    </form>
  );
}

/** App Router + live /api/v1/market & lazy universe/new-tokens connected GlobalSearch. */
export function GlobalSearch(props: GlobalSearchProps) {
  const router = useRouter();
  const pathname = usePathname();
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const [universe, setUniverse] = useState<readonly UniverseSearchToken[] | null>(null);
  const [newTokens, setNewTokens] = useState<readonly SearchNewToken[] | null>(
    props.initialNewTokens ?? null,
  );
  const [newTokensLoading, setNewTokensLoading] = useState(false);

  const enriched = usePerpsEnrichedTokens(
    useMemo(() => enrichTokens(REVIEWED_TOKENS, market.data?.tokens), [market.data]),
  );
  const searchTokens = useMemo(
    () => mergeUniverseTokens(props.tokens ?? enriched, universe),
    [props.tokens, enriched, universe],
  );

  const hasNewRef = useRef(props.initialNewTokens != null);
  const triggerNewTokens = useCallback(() => {
    if (!hasNewRef.current) setNewTokensLoading(true);
    void loadSearchNewTokens()
      .then((data) => {
        if (data !== null) {
          hasNewRef.current = true;
          setNewTokens(data);
        }
      })
      .finally(() => setNewTokensLoading(false));
  }, []);

  const handleOpen = useCallback(() => {
    void loadSearchUniverse().then((data) => data && setUniverse(data));
    triggerNewTokens();
  }, [triggerNewTokens]);

  useEffect(() => recordVisitedTokenPath(pathname), [pathname]);

  return (
    <GlobalSearchView
      key={pathname ?? "/"}
      {...props}
      tokens={searchTokens}
      browseTokens={enriched}
      newTokens={newTokens}
      newTokensLoading={newTokensLoading}
      onLoadNewTokens={triggerNewTokens}
      onOpen={handleOpen}
      onNavigate={(href) => router.push(href)}
    />
  );
}
