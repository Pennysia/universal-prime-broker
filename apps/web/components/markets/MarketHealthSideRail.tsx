"use client";

import type { WalletBalances } from "@upb/core/contract/balances";
import { createApiClient } from "@upb/core/contract/client";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { enrichTokens, formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { WalletContext } from "../../lib/wallet/WalletProvider";
import { buildPortfolioSummary } from "../pages/portfolio-math";
import { TokenLogo } from "../ui/TokenLogo";
import { AiInsightsRail } from "./AiInsightsRail";
import { formatMaxLeverage, formatSignedPct, type HealthWatchItem, pctTone } from "./health-types";
import styles from "./MarketHealthTerminal.module.css";
import type { MacroRegimeWire } from "./macro-regime-types";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const noSub = () => () => {};
const noSnap = () => null;

export interface MarketHealthSideRailProps {
  readonly watchlist: readonly HealthWatchItem[];
  readonly loading: boolean;
  readonly macroRegime?: MacroRegimeWire | null;
  readonly macroLoading?: boolean;
  readonly nowMs?: number;
  readonly initialBalances?: WalletBalances | null;
  readonly initialMarket?: readonly TokenMarketData[];
  readonly fetchFn?: typeof fetch;
}

function WatchMark({ item }: { readonly item: HealthWatchItem }) {
  if (item.logoUrl !== null) {
    return (
      // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
      <img src={item.logoUrl} alt="" width={22} height={22} className={styles["coinLogo"]} />
    );
  }
  return (
    <span className={styles["coinFallback"]} aria-hidden="true">
      {item.symbol.slice(0, 2)}
    </span>
  );
}

/** Right rail of the Market Health Terminal: Your holdings + Tokens to watch with live signal badges. */
export function MarketHealthSideRail({
  watchlist,
  loading,
  macroRegime = null,
  macroLoading = false,
  nowMs = 0,
  initialBalances,
  initialMarket,
  fetchFn = defaultFetch,
}: MarketHealthSideRailProps) {
  const walletCtx = useContext(WalletContext);
  const walletState = useSyncExternalStore(
    walletCtx?.store.subscribe ?? noSub,
    walletCtx?.store.get ?? noSnap,
    walletCtx?.store.get ?? noSnap,
  );
  const connectedAddress = walletState?.status === "connected" ? walletState.address : null;

  const [balances, setBalances] = useState<WalletBalances | null>(initialBalances ?? null);
  const [marketRows, setMarketRows] = useState<readonly TokenMarketData[] | undefined>(
    initialMarket,
  );
  const [holdingsLoading, setHoldingsLoading] = useState(false);

  useEffect(() => {
    if (connectedAddress === null || initialBalances !== undefined) return;
    const ctrl = new AbortController();
    const api = createApiClient(fetchFn, "");
    setHoldingsLoading(true);
    void Promise.all([
      api.balances(connectedAddress, { signal: ctrl.signal }).catch(() => null),
      api.market({ signal: ctrl.signal }).catch(() => null),
    ]).then(([bal, mkt]) => {
      if (ctrl.signal.aborted) return;
      setBalances(bal);
      if (mkt !== null) setMarketRows(mkt.tokens);
      setHoldingsLoading(false);
    });
    return () => ctrl.abort();
  }, [connectedAddress, fetchFn, initialBalances]);

  const enriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);
  const summary = useMemo(
    () => (balances !== null ? buildPortfolioSummary(balances, enriched) : null),
    [balances, enriched],
  );
  const topHoldings = summary?.holdings.slice(0, 4) ?? [];
  const visibleWatch = watchlist.slice(0, 6);

  return (
    <div className={styles["rightCol"]}>
      <section className={styles["card"]} aria-labelledby="mh-holdings-h">
        <div className={styles["cardHead"]}>
          <h2 id="mh-holdings-h" className={styles["cardTitle"]}>
            Your holdings
          </h2>
          <Link href="/portfolio" className={styles["seeAllLink"]}>
            See all →
          </Link>
        </div>

        {connectedAddress === null && initialBalances === undefined ? (
          <div className={styles["holdingsPrompt"]}>
            <p className={styles["holdingsPromptText"]}>
              Sign in to track live Solana spot holdings and daily PnL beside the market map.
            </p>
            <div className={styles["holdingsPromptActions"]}>
              {walletCtx?.auth.openSignIn != null ? (
                <button
                  type="button"
                  className={styles["compactPrimaryBtn"]}
                  onClick={() => walletCtx.auth.openSignIn?.()}
                >
                  Sign in
                </button>
              ) : null}
              <Link href="/portfolio" className={styles["compactGhostBtn"]}>
                Open portfolio
              </Link>
            </div>
          </div>
        ) : holdingsLoading && summary === null ? (
          <p className={styles["emptyInline"]}>Loading wallet balances…</p>
        ) : topHoldings.length === 0 ? (
          <div className={styles["holdingsPrompt"]}>
            <p className={styles["holdingsPromptText"]}>
              No reviewed Solana balances found for this wallet yet.
            </p>
            <Link href="/t/SOL" className={styles["compactGhostBtn"]}>
              Trade tokens →
            </Link>
          </div>
        ) : (
          <table className={styles["miniTable"]}>
            <thead>
              <tr>
                <th scope="col">Asset</th>
                <th scope="col" className={styles["num"]}>
                  Value
                </th>
                <th scope="col" className={styles["num"]}>
                  Today
                </th>
              </tr>
            </thead>
            <tbody>
              {topHoldings.map((row) => {
                const tone = pctTone(row.token.change24hPct);
                const toneCls =
                  tone === "up"
                    ? styles["toneUp"]
                    : tone === "down"
                      ? styles["toneDown"]
                      : styles["toneFlat"];
                return (
                  <tr key={row.token.mint}>
                    <td>
                      <Link href={tokenPath(row.token.symbol)} className={styles["holdingAsset"]}>
                        <TokenLogo
                          url={row.token.logoUrl}
                          mint={row.token.mint}
                          symbol={row.token.symbol}
                          size={20}
                        />
                        <span className={styles["holdingSym"]}>{row.token.symbol}</span>
                      </Link>
                    </td>
                    <td className={styles["num"]}>{formatUsd(row.valueUsd)}</td>
                    <td className={cx(styles["num"], toneCls)}>
                      {formatSignedPct(row.token.change24hPct)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className={cx(styles["card"], styles["watchCard"])} aria-labelledby="mh-watch-h">
        <div className={styles["cardHead"]}>
          <h2 id="mh-watch-h" className={styles["cardTitle"]}>
            Tokens to watch
          </h2>
          <span className={styles["cardHint"]}>Live signals</span>
        </div>

        {visibleWatch.length === 0 ? (
          <p className={styles["emptyInline"]}>
            {loading ? "Scanning live market signals…" : "No live watch signals right now."}
          </p>
        ) : (
          <ul className={styles["watchList"]}>
            {visibleWatch.map((item) => {
              const tone = pctTone(item.change24hPct);
              const toneCls =
                tone === "up"
                  ? styles["toneUp"]
                  : tone === "down"
                    ? styles["toneDown"]
                    : styles["toneFlat"];
              const leverageLabel = formatMaxLeverage(item.maxPerpLeverage);
              const content = (
                <>
                  <div className={styles["watchTop"]}>
                    <span className={styles["watchId"]}>
                      <WatchMark item={item} />
                      <span className={styles["watchSym"]}>{item.symbol}</span>
                      {leverageLabel !== null ? (
                        <span className={styles["leverageNote"]}>{leverageLabel}</span>
                      ) : null}
                      <span className={styles["watchName"]}>{item.name}</span>
                    </span>
                    <span className={cx(styles["watchPct"], toneCls)}>
                      {formatSignedPct(item.change24hPct)}
                    </span>
                  </div>
                  {item.badges.length > 0 ? (
                    <div className={styles["watchBadges"]}>
                      {item.badges.slice(0, 3).map((badge) => (
                        <span key={badge} className={styles["signalTag"]}>
                          {badge}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </>
              );
              return (
                <li key={item.id}>
                  {item.tradeHref !== null ? (
                    <Link href={item.tradeHref} className={styles["watchRow"]}>
                      {content}
                    </Link>
                  ) : (
                    <div className={styles["watchRowStatic"]}>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AiInsightsRail
        items={macroRegime?.insights.items ?? []}
        reason={macroRegime?.insights.reason ?? null}
        loading={macroLoading}
        nowMs={nowMs}
        variant="rail"
      />
    </div>
  );
}
