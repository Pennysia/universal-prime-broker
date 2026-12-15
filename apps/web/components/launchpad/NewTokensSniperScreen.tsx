"use client";

/**
 * Real-time safety-gated `/new-tokens` sniper feed.
 * Combines `/api/v1/new-tokens` with `/api/v1/new-tokens/stream` SSE (`Live WS` via CoinGecko G4
 * or `Polling` fallback), prepending new graduations cleanly without jarring scroll jumps, and
 * opening the upgraded `LaunchpadResearchDrawer` for `$100` executable quote & GT Score checks.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import type { LaunchpadToken, NewTokensFilter, NewTokensResponse } from "../markets/types";
import styles from "./Launchpad.module.css";
import { LaunchpadResearchDrawer } from "./LaunchpadResearchDrawer";
import { LaunchpadTokenCard } from "./LaunchpadTokenCard";
import { fetchNewTokensList, mergeNewTokens } from "./launchpad-model";
import type {
  LaunchpadEventKind,
  LaunchpadStreamItem,
  LaunchpadStreamSnapshot,
} from "./launchpad-types";
import { useNewTokensStream } from "./useNewTokensStream";

export interface NewTokensSniperScreenProps {
  readonly initialData?: NewTokensResponse | null;
  readonly initialFilter?: NewTokensFilter;
  readonly initialError?: string | null;
  readonly expandFirstGate?: boolean;
  readonly streamOverride?: LaunchpadStreamSnapshot | null;
}

export function NewTokensSniperScreen({
  initialData = null,
  initialFilter = "all",
  initialError = null,
  expandFirstGate = false,
  streamOverride = null,
}: NewTokensSniperScreenProps) {
  const [filter, setFilter] = useState<NewTokensFilter>(initialFilter);
  const [data, setData] = useState<NewTokensResponse | null>(initialData);
  const [liveTokens, setLiveTokens] = useState<readonly LaunchpadToken[]>([]);
  const [pendingItems, setPendingItems] = useState<readonly LaunchpadStreamItem[]>([]);
  const [eventKindByMint, setEventKindByMint] = useState<
    Readonly<Record<string, LaunchpadEventKind>>
  >({});
  const [inspected, setInspected] = useState<LaunchpadToken | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(initialData === null && initialError === null);
  const skippedInitial = useRef(false);
  const inspectedRef = useRef<LaunchpadToken | null>(null);
  inspectedRef.current = inspected;

  const onStreamItem = useCallback((item: LaunchpadStreamItem) => {
    setEventKindByMint((prev) => ({ ...prev, [item.token.mint]: item.eventType }));
    const scrolledDown = typeof window !== "undefined" && window.scrollY > 120;
    if (scrolledDown || inspectedRef.current !== null) {
      setPendingItems((prev) => {
        const rest = prev.filter((p) => p.token.mint !== item.token.mint);
        return [item, ...rest].slice(0, 50);
      });
      return;
    }
    setLiveTokens((prev) => mergeNewTokens(prev, [item.token], 50));
  }, []);

  const stream = useNewTokensStream({
    enabled: streamOverride === null,
    override: streamOverride,
    onItem: onStreamItem,
  });

  const loadTokens = useCallback(async (activeFilter: NewTokensFilter, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    const res = await fetchNewTokensList(activeFilter, fetch, signal);
    if (!res.ok) {
      if (res.aborted) return;
      setData(null);
      setError(res.message);
      setLoading(false);
      return;
    }
    setData(res.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!skippedInitial.current && (initialData !== null || initialError !== null)) {
      skippedInitial.current = true;
      return;
    }
    const controller = new AbortController();
    void loadTokens(filter, controller.signal);
    return () => controller.abort();
  }, [filter, initialData, initialError, loadTokens]);

  const revealPending = () => {
    if (pendingItems.length === 0) return;
    setLiveTokens((prev) =>
      mergeNewTokens(
        prev,
        pendingItems.map((p) => p.token),
        50,
      ),
    );
    setPendingItems([]);
  };

  const mergedAll = mergeNewTokens(data?.tokens ?? [], liveTokens, 100);
  const tokens = filter === "passed" ? mergedAll.filter((t) => t.gates.passed) : mergedAll;
  const passCount = tokens.filter((t) => t.gates.grade === "pass").length;
  const cautionCount = tokens.filter((t) => t.gates.grade === "caution").length;
  const rejectCount = tokens.filter((t) => t.gates.grade === "reject").length;

  const isWsLive = stream.status === "live" && stream.transport === "ws";
  const isPollingLive = stream.status === "live" && stream.transport === "polling";
  const liveLabel = isWsLive
    ? "Live WS"
    : isPollingLive
      ? "Polling"
      : stream.status === "connecting"
        ? "Connecting…"
        : "Polling";

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <div className={styles["titleRow"]}>
            <h1>New tokens</h1>
            <span className={styles["countPill"]}>
              {data || liveTokens.length > 0
                ? `${tokens.length} listed`
                : loading
                  ? "Scanning…"
                  : "0 listed"}
            </span>
            <span
              className={cx(
                styles["livePill"],
                isWsLive ? styles["livePillWs"] : styles["livePillPolling"],
              )}
              aria-live="polite"
            >
              <span
                className={cx(
                  styles["pulseDot"],
                  (isWsLive || isPollingLive) && styles["pulseActive"],
                )}
                aria-hidden="true"
              />
              {liveLabel}
            </span>
          </div>
          <p className={styles["lede"]}>
            Newly created and graduated Solana launchpad pools evaluated through fail-closed safety
            gates, live $100 executable quote checks, and CoinGecko on-chain intelligence.
          </p>
        </div>
        <div className={styles["headerActions"]}>
          <button
            type="button"
            className={styles["ghostBtn"]}
            onClick={() => void loadTokens(filter)}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh scanner"}
          </button>
        </div>
      </header>

      {pendingItems.length > 0 ? (
        <div className={styles["pendingBar"]} role="status" aria-live="polite">
          <span>
            {pendingItems.length} new graduation{pendingItems.length === 1 ? "" : "s"} arrived
          </span>
          <button type="button" className={styles["pendingBtn"]} onClick={revealPending}>
            Show latest
          </button>
        </div>
      ) : null}

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>Shown</dt>
          <dd className={styles["statValue"]}>{tokens.length}</dd>
          <dd className={styles["statNote"]}>
            {filter === "passed" ? "Filtered to gate passes" : "All discovered Solana pools"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Passed safety gates</dt>
          <dd className={styles["statValue"]}>{passCount}</dd>
          <dd className={styles["statNote"]}>Every authority and threshold verified</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Caution / Reject</dt>
          <dd className={styles["statValue"]}>
            {cautionCount} / {rejectCount}
          </dd>
          <dd className={styles["statNote"]}>Missing or risky checks fail closed</dd>
        </div>
      </dl>

      <div className={styles["tabs"]} role="tablist" aria-label="Safety gate filter">
        <button
          type="button"
          role="tab"
          aria-selected={filter === "all"}
          className={cx(styles["tab"], filter === "all" && styles["tabActive"])}
          onClick={() => setFilter("all")}
        >
          All tokens
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === "passed"}
          className={cx(styles["tab"], filter === "passed" && styles["tabActive"])}
          onClick={() => setFilter("passed")}
        >
          Passed safety gates
        </button>
      </div>

      {error !== null ? (
        <div className={styles["emptyPanel"]} role="alert">
          <h2 className={styles["emptyTitle"]}>Scanner feed unavailable</h2>
          <p className={styles["emptyBody"]}>{error}</p>
          <button
            type="button"
            className={styles["ghostBtn"]}
            onClick={() => void loadTokens(filter)}
          >
            Retry scanner
          </button>
        </div>
      ) : loading && tokens.length === 0 ? (
        <div className={styles["emptyPanel"]}>
          <h2 className={styles["emptyTitle"]}>Scanning new Solana pools…</h2>
          <p className={styles["emptyBody"]}>
            Checking recent pool creations and evaluating on-chain token safety gates.
          </p>
        </div>
      ) : tokens.length === 0 ? (
        <div className={styles["emptyPanel"]}>
          <h2 className={styles["emptyTitle"]}>
            {filter === "passed"
              ? "No new tokens currently pass every safety gate"
              : "No newly created pools returned"}
          </h2>
          <p className={styles["emptyBody"]}>
            {filter === "passed"
              ? "Safety gates fail closed when authority revocation, Token-2022 extensions, liquidity, or top-10 concentration cannot be verified."
              : "Check back shortly or refresh the scanner to poll new Solana pools."}
          </p>
          {filter === "passed" ? (
            <button type="button" className={styles["ghostBtn"]} onClick={() => setFilter("all")}>
              View all tokens
            </button>
          ) : null}
        </div>
      ) : (
        <ul className={styles["tokenGrid"]}>
          {tokens.map((token, idx) => {
            const kind = eventKindByMint[token.mint];
            return (
              <LaunchpadTokenCard
                key={`${token.mint}-${token.poolAddress}`}
                token={token}
                {...(kind === undefined ? {} : { eventKind: kind })}
                expandGate={expandFirstGate && idx === 0}
                onInspect={setInspected}
              />
            );
          })}
        </ul>
      )}

      <p className={styles["footNote"]}>
        New-pool discovery powered by CoinGecko &amp; GeckoTerminal API. Missing safety signals are
        shown as — and fail closed rather than passing silently.
      </p>

      <LaunchpadResearchDrawer token={inspected} onClose={() => setInspected(null)} />
    </article>
  );
}
