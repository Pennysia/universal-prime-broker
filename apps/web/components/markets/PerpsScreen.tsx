"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { SkeletonTable } from "../ui/Skeleton";
import { DerivativesMacroStrip, type DerivativesMacroWire } from "./DerivativesMacroStrip";
import styles from "./Markets.module.css";
import { sortPerpsSymbols, venueLabel } from "./markets-model";
import { PerpsFundingCarryPanel } from "./PerpsFundingCarryPanel";
import { PerpsMarketTable } from "./PerpsMarketTable";
import { PerpsOrderbookPanel } from "./PerpsOrderbookPanel";
import { PerpsPreviewPanel } from "./PerpsPreviewPanel";
import { PerpsUnderlyingsStrip, type PerpsUnderlyingsWire } from "./PerpsUnderlyingsStrip";
import { indexCexBenchmarks } from "./perps-cex-edge";
import { fetchPerpsMarketsLive, useDerivativesMacro } from "./perps-cex-format";
import type {
  PerpsMarket,
  PerpsMarketsResponse,
  PerpsOrderbookResponse,
  PerpsPreviewError,
  PerpsPreviewResponse,
} from "./types";

const INITIAL_VISIBLE = 12;

export interface PerpsScreenProps {
  readonly initialMarkets?: PerpsMarketsResponse | null;
  readonly initialMarketsError?: string | null;
  readonly initialPreview?: PerpsPreviewResponse | null;
  readonly initialPreviewError?: PerpsPreviewError | null;
  readonly initialOrderbook?: PerpsOrderbookResponse | null;
  readonly initialDerivatives?: DerivativesMacroWire | null;
  readonly initialUnderlyings?: PerpsUnderlyingsWire | null;
  readonly nowMs?: number;
}

export function PerpsScreen({
  initialMarkets = null,
  initialMarketsError = null,
  initialPreview = null,
  initialPreviewError = null,
  initialOrderbook,
  initialDerivatives,
  initialUnderlyings,
  nowMs,
}: PerpsScreenProps) {
  const [data, setData] = useState(initialMarkets);
  const [error, setError] = useState(initialMarketsError);
  const [loading, setLoading] = useState(initialMarkets === null && initialMarketsError === null);
  const [filterSymbol, setFilterSymbol] = useState("ALL");
  const [searchText, setSearchText] = useState("");
  const [showAllMarkets, setShowAllMarkets] = useState(false);
  const [previewSymbol, setPreviewSymbol] = useState("SOL");
  const { data: derivatives } = useDerivativesMacro(initialDerivatives);
  const loadMarkets = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    const res = await fetchPerpsMarketsLive(signal);
    if (res.ok) setData(res.data);
    else if (!res.aborted) {
      setData(null);
      setError(res.message);
    }
    if (res.ok || !res.aborted) setLoading(false);
  }, []);

  useEffect(() => {
    if (initialMarkets !== null || initialMarketsError !== null) return;
    const controller = new AbortController();
    void loadMarkets(controller.signal);
    return () => controller.abort();
  }, [initialMarkets, initialMarketsError, loadMarkets]);

  const symbols = useMemo(
    () => (data ? sortPerpsSymbols(Object.keys(data.marketsBySymbol), data.marketsBySymbol) : []),
    [data],
  );
  const activePreviewSymbol =
    symbols.length === 0 || symbols.includes(previewSymbol) ? previewSymbol : (symbols[0] ?? "SOL");
  const filteredSymbols = useMemo(() => {
    const q = searchText.trim().toUpperCase();
    return symbols.filter(
      (s) =>
        (filterSymbol === "ALL" || s === filterSymbol) && (q === "" || s.toUpperCase().includes(q)),
    );
  }, [symbols, filterSymbol, searchText]);
  const visibleSymbols =
    showAllMarkets || searchText.trim() !== "" || filterSymbol !== "ALL"
      ? filteredSymbols
      : filteredSymbols.slice(0, INITIAL_VISIBLE);
  const selectedMarkets: readonly PerpsMarket[] = data?.marketsBySymbol[activePreviewSymbol] ?? [];
  const maxLeverageForSelected =
    selectedMarkets.length > 0 ? Math.max(...selectedMarkets.map((m) => m.maxLeverage)) : null;
  const onlineVenues = data ? data.venues.filter((v) => v.ok).length : 0;
  const totalVenues = data ? data.venues.length : 8;
  const effectiveNow = nowMs ?? data?.observedAt ?? derivatives?.observedAt ?? Date.now();
  const cexMap = useMemo(
    () =>
      indexCexBenchmarks(derivatives?.tickers ?? [], derivatives?.observedAt ?? null, effectiveNow),
    [derivatives, effectiveNow],
  );
  const venueSummaryText =
    data !== null && data.venues.length > 0
      ? data.venues.map((v) => venueLabel(v.venue)).join(" · ")
      : "Pacifica · Phoenix · Jupiter · GMTrade · Bulk · Bullet · Imperial · Velocity";

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <div className={styles["titleRow"]}>
            <h1>Perps Analytics</h1>
            <span className={styles["countPill"]}>
              {symbols.length} {symbols.length === 1 ? "market" : "markets"}
            </span>
          </div>
          <p className={styles["lede"]}>
            Compare live mark prices, funding carry, open interest, L2 depth, and max leverage
            across Solana-native perpetual venues.
          </p>
        </div>
        <div className={styles["headerActions"]}>
          <button
            type="button"
            className={styles["ghostBtn"]}
            onClick={() => void loadMarkets()}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh markets"}
          </button>
        </div>
      </header>

      {data !== null && data.venues.length > 0 ? (
        <ul className={styles["statusRow"]} aria-label="Perps venue connectivity">
          {data.venues.map((v) => (
            <li key={v.venue} className={styles["statusPill"]}>
              <span
                className={cx(
                  styles["statusDot"],
                  v.ok ? styles["statusDotOk"] : styles["statusDotOff"],
                )}
                aria-hidden="true"
              />
              <span>{venueLabel(v.venue)}</span>
              <span className={styles["muted"]}>{v.ok ? `${v.count} live` : "offline"}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>Venues online</dt>
          <dd className={styles["statValue"]}>
            {onlineVenues} / {totalVenues}
          </dd>
          <dd className={styles["statNote"]}>{venueSummaryText}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Tracked symbols</dt>
          <dd className={styles["statValue"]}>{symbols.length}</dd>
          <dd className={styles["statNote"]}>Grouped side by side per asset</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Preview market</dt>
          <dd className={styles["statValue"]}>{activePreviewSymbol}-PERP</dd>
          <dd className={styles["statNote"]}>
            {maxLeverageForSelected !== null
              ? `Up to ${maxLeverageForSelected}x venue leverage`
              : "Select a market to preview"}
          </dd>
        </div>
      </dl>

      <DerivativesMacroStrip
        initialData={derivatives}
        onPreview={setPreviewSymbol}
        nowMs={effectiveNow}
        {...(data === null ? {} : { marketsBySymbol: data.marketsBySymbol })}
      />
      <PerpsUnderlyingsStrip
        onPreview={setPreviewSymbol}
        {...(initialUnderlyings === undefined ? {} : { initialData: initialUnderlyings })}
      />
      {data !== null ? (
        <PerpsFundingCarryPanel
          marketsBySymbol={data.marketsBySymbol}
          onPreview={setPreviewSymbol}
        />
      ) : null}

      <div className={styles["perpsGrid"]}>
        <section className={styles["marketsColumn"]} aria-label="Cross-venue perpetual markets">
          {symbols.length > 0 ? (
            <div className={styles["filterBar"]}>
              <input
                type="search"
                className={styles["searchInput"]}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Filter symbol (SOL, BTC, NVDA…)"
                aria-label="Filter perpetual markets"
              />
              <section className={styles["chipList"]} aria-label="Filter by symbol">
                <button
                  type="button"
                  className={cx(styles["chip"], filterSymbol === "ALL" && styles["chipActive"])}
                  aria-pressed={filterSymbol === "ALL"}
                  onClick={() => setFilterSymbol("ALL")}
                >
                  All markets
                </button>
                {symbols.slice(0, 12).map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    className={cx(styles["chip"], filterSymbol === sym && styles["chipActive"])}
                    aria-pressed={filterSymbol === sym}
                    onClick={() => {
                      setFilterSymbol(sym);
                      setPreviewSymbol(sym);
                    }}
                  >
                    {sym}
                  </button>
                ))}
              </section>
            </div>
          ) : null}

          {error !== null ? (
            <div className={styles["emptyPanel"]} role="alert">
              <h2 className={styles["emptyTitle"]}>Perps markets unavailable</h2>
              <p className={styles["emptyBody"]}>{error}</p>
              <button
                type="button"
                className={styles["ghostBtn"]}
                onClick={() => void loadMarkets()}
              >
                Retry feed
              </button>
            </div>
          ) : loading && data === null ? (
            <div className={styles["emptyPanel"]}>
              <SkeletonTable rows={6} label="Loading live perps markets…" />
            </div>
          ) : visibleSymbols.length === 0 ? (
            <div className={styles["emptyPanel"]}>
              <h2 className={styles["emptyTitle"]}>No live perps markets reported</h2>
              <p className={styles["emptyBody"]}>
                None of the configured Solana perpetual venues returned active markets matching this
                filter right now.
              </p>
            </div>
          ) : (
            <>
              {visibleSymbols.map((sym) => (
                <PerpsMarketTable
                  key={sym}
                  symbol={sym}
                  rows={data?.marketsBySymbol[sym] ?? []}
                  onPreview={setPreviewSymbol}
                  cexMap={cexMap}
                  nowMs={effectiveNow}
                />
              ))}
              {filteredSymbols.length > visibleSymbols.length ? (
                <button
                  type="button"
                  className={styles["ghostBtn"]}
                  onClick={() => setShowAllMarkets(true)}
                >
                  Show all {filteredSymbols.length} markets
                </button>
              ) : null}
            </>
          )}
        </section>

        <aside className={styles["sideColumn"]} aria-label="Orderbook and preview">
          <PerpsPreviewPanel
            symbols={symbols}
            selectedSymbol={activePreviewSymbol}
            onSelectSymbol={setPreviewSymbol}
            maxLeverage={maxLeverageForSelected}
            initialPreview={initialPreview}
            initialError={initialPreviewError}
          />
          <PerpsOrderbookPanel symbol={activePreviewSymbol} initialBook={initialOrderbook} />
        </aside>
      </div>

      <p className={styles["footNote"]}>
        Previews and L2 orderbooks use live venue feeds checked against server-side guardrails.
        Missing metrics appear as — and are never synthesized.
      </p>
    </article>
  );
}
