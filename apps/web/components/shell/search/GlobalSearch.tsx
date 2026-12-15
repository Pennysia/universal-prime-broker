"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useResource } from "../../../lib/api/useResource";
import { enrichTokens } from "../../../lib/market/catalog";
import { usePerpsEnrichedTokens } from "../../../lib/perps/token-perps";
import {
  type GlobalSearchProps,
  GlobalSearchView,
  type GlobalSearchViewProps,
} from "./GlobalSearchView";
import { recordVisitedTokenPath } from "./recent";
import { loadSearchNewTokens, type SearchNewToken } from "./search-feeds";
import {
  loadSearchUniverse,
  mergeUniverseTokens,
  type UniverseSearchToken,
} from "./universe-cache";

export { type GlobalSearchProps, GlobalSearchView, type GlobalSearchViewProps };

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
