"use client";

import type { ScreenerEvaluation } from "@upb/core/screener-score";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useScreenerAlerts } from "../../lib/market/screener-alerts";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import type { TokenUniverseWire } from "../markets/intelligence-types";
import {
  buildObservedByMint,
  buildRiskCheckLogEntry,
  buildScreenLogEntries,
  countDecisionVerdicts,
  type DecisionLogEntry,
  evaluatePoolWithIntel,
} from "./decision-log";
import styles from "./Screener.module.css";
import { ScreenerDecisionLog } from "./ScreenerDecisionLog";
import { ScreenerFilters } from "./ScreenerFilters";
import { ScreenerKpiGrid, ScreenerPipelineBar } from "./ScreenerPipelineBar";
import { ScreenerPoolTable } from "./ScreenerPoolTable";
import { ScreenerUniverseTab } from "./ScreenerUniverseTab";
import {
  buildScreenerApiUrl,
  type PoolFilterState,
  SCREENER_PRESETS,
  type ScreenedPoolWire,
  type ScreenerApiResponse,
  type ScreenerMode,
  type ScreenerPresetMeta,
  summarizeScreenedPools,
} from "./screener-types";

export interface ScreenerTerminalProps {
  readonly initialMode?: ScreenerMode;
  readonly initialPools?: readonly ScreenedPoolWire[] | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly fetchFn?: typeof fetch;
}

const DEFAULT_PRESET = SCREENER_PRESETS[0] as ScreenerPresetMeta;
const MAX_LOG_ENTRIES = 120;

/** `/screener` — 5-Stage Solana Prime Trading Screener powered by CoinGecko Onchain Megafilter. */
export function ScreenerTerminal({
  initialMode = "pools",
  initialPools,
  initialUniverse,
  fetchFn = fetch,
}: ScreenerTerminalProps) {
  const [mode, setMode] = useState<ScreenerMode>(initialMode);
  const [filters, setFilters] = useState<PoolFilterState>(DEFAULT_PRESET.defaults);
  const [pools, setPools] = useState<readonly ScreenedPoolWire[]>(initialPools ?? []);
  const [poolsLoading, setPoolsLoading] = useState(initialPools === undefined);
  const [poolsReason, setPoolsReason] = useState<string | null>(null);
  const [decisionLog, setDecisionLog] = useState<readonly DecisionLogEntry[]>(() =>
    initialPools && initialPools.length > 0
      ? buildScreenLogEntries(initialPools, DEFAULT_PRESET.defaults.preset, Date.now())
      : [],
  );
  const [intelByMint, setIntelByMint] = useState<
    Readonly<Record<string, TokenIntelPayload | null>>
  >({});
  const [loggedRiskPools, setLoggedRiskPools] = useState<ReadonlySet<string>>(() => new Set());
  const [universe, setUniverse] = useState<TokenUniverseWire | null>(initialUniverse ?? null);
  const [uniLoading, setUniLoading] = useState(false);
  const activeCtrl = useRef<AbortController | null>(null);
  const alerts = useScreenerAlerts();

  const runPoolScreen = useCallback(
    async (nextFilters: PoolFilterState) => {
      activeCtrl.current?.abort();
      const ctrl = new AbortController();
      activeCtrl.current = ctrl;
      setPoolsLoading(true);
      setPoolsReason(null);
      try {
        const res = await fetchFn(buildScreenerApiUrl(nextFilters), {
          headers: { accept: "application/json" },
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (!res.ok) {
          setPools([]);
          setPoolsReason(`HTTP ${res.status}`);
          return;
        }
        const body = (await res.json().catch(() => null)) as ScreenerApiResponse | null;
        if (ctrl.signal.aborted) return;
        if (body !== null && Array.isArray(body.pools)) {
          setPools(body.pools);
          setPoolsReason(body.reason);
          if (body.pools.length > 0) {
            const stamp = typeof body.observedAt === "number" ? body.observedAt : Date.now();
            const entries = buildScreenLogEntries(body.pools, nextFilters.preset, stamp);
            setDecisionLog((prev) =>
              [...prev.filter((e) => e.stage === "risk_check"), ...entries].slice(
                0,
                MAX_LOG_ENTRIES,
              ),
            );
          }
        } else {
          setPools([]);
          setPoolsReason("bad_response");
        }
      } catch {
        if (!ctrl.signal.aborted) {
          setPools([]);
          setPoolsReason("unreachable");
        }
      } finally {
        if (!ctrl.signal.aborted) setPoolsLoading(false);
      }
    },
    [fetchFn],
  );

  const handleRiskChecked = useCallback(
    (pool: ScreenedPoolWire, intel: TokenIntelPayload | null, evaluation: ScreenerEvaluation) => {
      const mint = pool.baseTokenMint;
      if (mint !== null) {
        setIntelByMint((prev) => (prev[mint] === intel ? prev : { ...prev, [mint]: intel }));
      }
      setLoggedRiskPools((prev) =>
        prev.has(pool.poolAddress) ? prev : new Set(prev).add(pool.poolAddress),
      );
      const entry = buildRiskCheckLogEntry(pool, filters.preset, evaluation, Date.now());
      setDecisionLog((prev) => [entry, ...prev].slice(0, MAX_LOG_ENTRIES));
    },
    [filters.preset],
  );

  const handleClearLog = useCallback(() => {
    setDecisionLog([]);
    setLoggedRiskPools(new Set());
  }, []);

  useEffect(() => {
    if (initialPools !== undefined) return;
    void runPoolScreen(DEFAULT_PRESET.defaults);
    return () => activeCtrl.current?.abort();
  }, [initialPools, runPoolScreen]);

  useEffect(() => {
    if (mode !== "tokens" || universe !== null || initialUniverse !== undefined) return;
    const ctrl = new AbortController();
    setUniLoading(true);
    void fetchFn("/api/v1/tokens/universe?limit=250", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<TokenUniverseWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && Array.isArray(body.tokens)) setUniverse(body);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setUniLoading(false);
      });
    return () => ctrl.abort();
  }, [mode, universe, initialUniverse, fetchFn]);

  const summary = useMemo(() => summarizeScreenedPools(pools), [pools]);
  const verdictCounts = useMemo(
    () =>
      countDecisionVerdicts(
        pools.map((p) => ({
          evaluation: evaluatePoolWithIntel(
            p,
            p.baseTokenMint !== null ? (intelByMint[p.baseTokenMint] ?? null) : null,
          ),
        })),
      ),
    [pools, intelByMint],
  );
  const observedByMint = useMemo(() => buildObservedByMint(pools), [pools]);

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <div className={styles["titleRow"]}>
            <h1>Solana Trading Screener</h1>
            <span className={styles["proPill"]}>CoinGecko Onchain Megafilter</span>
          </div>
          <p className={styles["lede"]}>
            5-stage Solana prime screener: screen live DEX pools via CoinGecko, apply profile-aware
            hard gates, score 0–100 with Pennysia&apos;s model, audit every verdict in the Decision
            Log, and bookmark, alert, or trade across 40 spot &amp; 8 perp venues.
          </p>
        </div>

        <div className={styles["modeTabs"]} role="tablist" aria-label="Screener mode">
          {(
            [
              ["pools", "DEX Pool Screener"],
              ["log", `Decision Log (${decisionLog.length})`],
              ["tokens", "Token Screener (200+)"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              className={cx(styles["modeBtn"], mode === id && styles["modeBtnActive"])}
              onClick={() => setMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <ScreenerPipelineBar
        mode={mode}
        screenedCount={pools.length}
        verdictCounts={verdictCounts}
        logCount={decisionLog.length}
        alertCount={alerts.rules.length}
        onSelectMode={setMode}
      />

      {mode === "pools" ? (
        <>
          <ScreenerKpiGrid summary={summary} verdictCounts={verdictCounts} loading={poolsLoading} />

          <ScreenerFilters
            filters={filters}
            loading={poolsLoading}
            onSelectPreset={(preset) => {
              setFilters(preset.defaults);
              void runPoolScreen(preset.defaults);
            }}
            onChange={setFilters}
            onApply={() => void runPoolScreen(filters)}
          />

          {poolsReason !== null ? (
            <p className={styles["warnBanner"]} role="alert">
              CoinGecko pool screener returned no live rows ({poolsReason}). Missing data fails
              closed and is never synthesized.
            </p>
          ) : null}

          <ScreenerPoolTable
            pools={pools}
            loading={poolsLoading}
            fetchFn={fetchFn}
            intelByMint={intelByMint}
            loggedRiskPools={loggedRiskPools}
            onRiskChecked={handleRiskChecked}
          />

          <ScreenerDecisionLog
            entries={decisionLog}
            observedByMint={observedByMint}
            onClear={handleClearLog}
          />
        </>
      ) : mode === "log" ? (
        <ScreenerDecisionLog
          entries={decisionLog}
          observedByMint={observedByMint}
          onClear={handleClearLog}
        />
      ) : (
        <ScreenerUniverseTab universe={universe} loading={uniLoading} />
      )}

      <p className={styles["footNote"]}>
        Data provided by{" "}
        <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
          CoinGecko
        </a>{" "}
        &amp;{" "}
        <a
          href="https://www.geckoterminal.com/solana/pools"
          target="_blank"
          rel="noopener noreferrer"
        >
          GeckoTerminal
        </a>
        . Composite scores and verdicts are generated by Pennysia&apos;s own model and are not
        CoinGecko API fields. Missing metrics display as — and are never synthesized.{" "}
        <Link href="/markets">Markets overview</Link> · <Link href="/new-tokens">New launches</Link>{" "}
        · <Link href="/perps">Perpetuals</Link>
      </p>
    </article>
  );
}
