"use client";

import { isAddress } from "@upb/core/model/amount";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import styles from "./WalletProfiler.module.css";
import { BagCompositionTable, TokenPnlTable } from "./WalletProfilerTables";
import { TransfersLedgerTable } from "./WalletTransfersTable";
import {
  ANALYST_TIER_REQUIRED_COPY,
  fetchWalletIntel,
  formatSignedUsdValue,
  type WalletIntelWire,
  walletProfilerHref,
} from "./wallet-intel-api";

export interface WalletProfilerViewProps {
  readonly address: string;
  readonly initialData?: WalletIntelWire | null;
  readonly fetchFn?: typeof fetch;
  readonly nowMs?: number;
}

type ProfilerTab = "all" | "bag" | "pnl" | "transfers";

function toneClass(value: number | null): string | undefined {
  if (value === null || !Number.isFinite(value) || value === 0) return undefined;
  return value > 0 ? styles["pos"] : styles["neg"];
}

/** Smart-Money / Whale Profiler view for `/wallet/[addr]`. */
export function WalletProfilerView({
  address,
  initialData,
  fetchFn,
  nowMs = 0,
}: WalletProfilerViewProps) {
  const router = useRouter();
  const trimmed = address.trim();
  const validAddr = isAddress(trimmed);
  const [data, setData] = useState<WalletIntelWire | null>(initialData ?? null);
  const [loading, setLoading] = useState(validAddr && initialData === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProfilerTab>("all");
  const [copied, setCopied] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (!validAddr || initialData !== undefined) return;
    const ctrl = new AbortController();
    setLoading(true);
    setLoadError(null);
    void fetchWalletIntel(trimmed, fetchFn, ctrl.signal).then((res) => {
      if (ctrl.signal.aborted) return;
      if (res.ok) setData(res.data);
      else if (res.message !== "aborted") setLoadError(res.message);
      setLoading(false);
    });
    return () => ctrl.abort();
  }, [trimmed, validAddr, initialData, fetchFn]);

  const handleCopy = () => {
    if (!validAddr || typeof navigator === "undefined") return;
    void navigator.clipboard?.writeText(trimmed).then(
      () => setCopied(true),
      () => undefined,
    );
  };

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    const candidate = searchInput.trim();
    if (!isAddress(candidate)) {
      setSearchError("Enter a valid 32-byte Solana base58 wallet address.");
      return;
    }
    setSearchError(null);
    router.push(walletProfilerHref(candidate));
  };

  const effectiveNow = nowMs > 0 ? nowMs : (data?.observedAt ?? Date.now());
  const summary = data?.summary ?? null;

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerLeft"]}>
          <span className={styles["eyebrow"]}>Smart-Money &amp; Whale Profiler</span>
          <h1 className={styles["title"]}>
            {validAddr ? shortAddress(trimmed) : "Invalid wallet address"}
          </h1>
          {validAddr ? (
            <div className={styles["addrRow"]}>
              <span className={styles["monoAddr"]}>{trimmed}</span>
              <button type="button" className={styles["chipBtn"]} onClick={handleCopy}>
                {copied ? "Copied" : "Copy"}
              </button>
              <a
                href={`https://solscan.io/account/${encodeURIComponent(trimmed)}`}
                target="_blank"
                rel="noopener noreferrer"
                className={styles["chipBtn"]}
              >
                Solscan ↗
              </a>
              <Link
                href={`/report?wallet=${encodeURIComponent(trimmed)}`}
                className={styles["chipBtn"]}
              >
                Fill Report →
              </Link>
            </div>
          ) : (
            <p className={styles["muted"]}>
              The address in the URL is not a valid Solana base58 public key.
            </p>
          )}
        </div>

        <form className={styles["lookupForm"]} onSubmit={handleLookup} noValidate>
          <label htmlFor="wallet-profiler-lookup" className={styles["srOnly"]}>
            Inspect another Solana wallet address
          </label>
          <input
            id="wallet-profiler-lookup"
            type="text"
            className={styles["lookupInput"]}
            placeholder="Inspect another Solana address…"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (searchError !== null) setSearchError(null);
            }}
          />
          <button type="submit" className={styles["lookupBtn"]}>
            Profile
          </button>
          {searchError !== null ? (
            <span className={styles["lookupErr"]} role="alert">
              {searchError}
            </span>
          ) : null}
        </form>
      </header>

      {!validAddr ? null : loading ? (
        <section className={styles["stateCard"]} role="status">
          <p className={styles["muted"]}>Loading Solana wallet PnL, SPL bag, and transfers…</p>
        </section>
      ) : loadError !== null ? (
        <section className={styles["stateCard"]} role="alert">
          <p className={styles["noticeText"]}>{loadError}</p>
        </section>
      ) : data !== null ? (
        <>
          {data.tierRequired ? (
            <section className={styles["tierBanner"]} role="status">
              <strong>{ANALYST_TIER_REQUIRED_COPY}</strong>
              <span>
                Configure a CoinGecko Analyst or Pro API key on the server to unlock on-chain wallet
                PnL, bag composition, and transfer forensics.
              </span>
            </section>
          ) : null}

          <dl className={styles["kpiGrid"]} aria-label="Wallet performance summary">
            <div className={styles["kpiCard"]}>
              <dt className={styles["kpiLabel"]}>Realized PnL</dt>
              <dd
                className={cx(styles["kpiValue"], toneClass(summary?.totalRealizedPnlUsd ?? null))}
              >
                {formatSignedUsdValue(summary?.totalRealizedPnlUsd ?? null)}
              </dd>
              <dd className={styles["kpiNote"]}>Closed SPL swaps</dd>
            </div>
            <div className={styles["kpiCard"]}>
              <dt className={styles["kpiLabel"]}>Unrealized PnL</dt>
              <dd
                className={cx(
                  styles["kpiValue"],
                  toneClass(summary?.totalUnrealizedPnlUsd ?? null),
                )}
              >
                {formatSignedUsdValue(summary?.totalUnrealizedPnlUsd ?? null)}
              </dd>
              <dd className={styles["kpiNote"]}>Open SPL inventory</dd>
            </div>
            <div className={styles["kpiCard"]}>
              <dt className={styles["kpiLabel"]}>SPL Bag Value</dt>
              <dd className={styles["kpiValue"]}>{formatUsd(summary?.totalValueUsd ?? null)}</dd>
              <dd className={styles["kpiNote"]}>
                {summary?.totalTokens !== null && summary?.totalTokens !== undefined
                  ? `${summary.totalTokens} tracked tokens`
                  : "Tracked SPL tokens"}
              </dd>
            </div>
            <div className={styles["kpiCard"]}>
              <dt className={styles["kpiLabel"]}>Win Rate</dt>
              <dd className={styles["kpiValue"]}>
                {summary?.winRatePct !== null && summary?.winRatePct !== undefined
                  ? `${summary.winRatePct.toFixed(1)}%`
                  : "—"}
              </dd>
              <dd className={styles["kpiNote"]}>
                {summary?.winningTokens !== null &&
                summary?.winningTokens !== undefined &&
                summary?.evaluatedTokens !== null &&
                summary?.evaluatedTokens !== undefined
                  ? `${summary.winningTokens}/${summary.evaluatedTokens} profitable tokens`
                  : "No closed token stats"}
              </dd>
            </div>
            <div className={styles["kpiCard"]}>
              <dt className={styles["kpiLabel"]}>Traded Volume</dt>
              <dd className={styles["kpiValue"]}>
                {formatCompact(summary?.totalVolumeUsd ?? null)}
              </dd>
              <dd className={styles["kpiNote"]}>
                {summary?.totalTrades !== null && summary?.totalTrades !== undefined
                  ? `${summary.totalTrades} swaps observed`
                  : "Buy + sell notional"}
              </dd>
            </div>
          </dl>

          <div className={styles["tabBar"]} role="tablist" aria-label="Wallet profiler sections">
            {(
              [
                ["all", "Overview"],
                ["bag", `SPL Bag (${data.balances.length})`],
                ["pnl", `Token PnL (${data.tokenStats.length})`],
                ["transfers", `Transfers (${data.transfers.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={cx(styles["tabBtn"], tab === id && styles["tabBtnOn"])}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={styles["stack"]}>
            {tab === "all" || tab === "bag" ? (
              <BagCompositionTable balances={data.balances} error={data.errors.balances} />
            ) : null}
            {tab === "all" || tab === "pnl" ? (
              <TokenPnlTable stats={data.tokenStats} error={data.errors.pnl} />
            ) : null}
            {tab === "all" || tab === "transfers" ? (
              <TransfersLedgerTable
                transfers={data.transfers}
                error={data.errors.transfers}
                nowMs={effectiveNow}
              />
            ) : null}
          </div>

          <footer className={styles["foot"]}>
            <span>On-chain wallet intelligence via CoinGecko API · Memory-only cache</span>
          </footer>
        </>
      ) : null}
    </article>
  );
}
