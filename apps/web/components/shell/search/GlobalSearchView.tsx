"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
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
import { type EnrichedToken, enrichTokens } from "../../../lib/market/catalog";
import { PROVIDER_PROFILES, type ProviderProfile } from "../../../lib/providers/catalog";
import { usePresence } from "../../../lib/trade/use-popover";
import { cx } from "../../../lib/ui/cx";
import type { SearchPoolHit } from "./pool-discovery";
import { pushRecent } from "./recent";
import styles from "./Search.module.css";
import { SearchBrowse } from "./SearchBrowse";
import { SearchInputBar } from "./SearchInputBar";
import { SearchResults, visibleResultGroups } from "./SearchResults";
import type { SearchFeed, SearchNewToken } from "./search-feeds";
import { type SearchableToken, type SearchResultItem, searchCatalog } from "./search-index";
import { usePoolDiscovery } from "./use-pool-discovery";

const DEFAULT_ENRICHED = enrichTokens(REVIEWED_TOKENS);

/** Breakpoint matching `@media (max-width: 1279px)` where GlobalSearch uses the full-screen modal. */
export const SEARCH_MOBILE_MEDIA = "(max-width: 1279px)";

/** True while the active viewport renders GlobalSearch in full-screen compact modal mode. */
export function isCompactSearchViewport(
  matchMediaFn?: (query: string) => { readonly matches: boolean },
): boolean {
  const mm =
    matchMediaFn ??
    (typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia.bind(window)
      : null);
  return mm?.(SEARCH_MOBILE_MEDIA).matches ?? false;
}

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
  readonly initialVerifiedMints?: readonly string[] | null;
  readonly initialPoolResults?: readonly SearchPoolHit[] | null;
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
  initialVerifiedMints,
  initialPoolResults,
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
  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(-1);

  const openDropdown = () => {
    setOpen(true);
    onOpen?.();
  };
  const openFromMobile = () => {
    openDropdown();
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const enrichedBrowse = useMemo(
    () => browseTokens ?? toBrowseTokens(tokens),
    [browseTokens, tokens],
  );
  const result = useMemo(() => searchCatalog(query, tokens, providers), [query, tokens, providers]);
  const { verifiedMints, poolItems, poolLoading } = usePoolDiscovery({
    open,
    query,
    localTokens: result.tokens,
    ...(initialVerifiedMints !== undefined ? { initialVerifiedMints } : {}),
    ...(initialPoolResults !== undefined ? { initialPoolResults } : {}),
  });
  const visibleItems = useMemo(
    () => visibleResultGroups(result, poolItems).items,
    [result, poolItems],
  );

  const trimmed = result.query;
  const showing = open && trimmed !== "";
  const activeItem =
    showing && activeIndex >= 0 && activeIndex < visibleItems.length
      ? (visibleItems[activeIndex] ?? null)
      : null;

  const close = useCallback(() => {
    setOpen(false);
    setActiveIndex(-1);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, []);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const onPointerDown = (event: PointerEvent) => {
      if (isCompactSearchViewport()) return;
      const target = event.target;
      if (target instanceof Node && !formRef.current?.contains(target)) {
        close();
      }
    };
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [open, close]);

  const selectItem = (item: SearchResultItem) => {
    const mint = item.token?.mint ?? item.pool?.baseTokenMint;
    if (mint) pushRecent("searched", mint);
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
        if (isCompactSearchViewport()) return;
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
              poolItems={poolItems}
              poolLoading={poolLoading}
              verifiedMints={verifiedMints}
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
