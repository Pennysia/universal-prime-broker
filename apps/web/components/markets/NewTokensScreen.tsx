"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { poolUrl, shortAddress, tokenUrl } from "../../lib/ui/links";
import { Badge } from "../ui/Badge";
import { ExternalLink } from "../ui/ExternalLink";
import styles from "./Markets.module.css";
import { formatDecimalUsd, formatTop10Pct } from "./markets-model";
import { SafetyGateBadge } from "./SafetyGateBadge";
import type { ApiErrorEnvelope, NewTokensFilter, NewTokensResponse } from "./types";

const PROGRAM_LABEL: Readonly<Record<"spl-token" | "token-2022" | "unknown", string>> = {
  "spl-token": "SPL Token",
  "token-2022": "Token-2022",
  unknown: "Program unknown",
};

export interface NewTokensScreenProps {
  readonly initialData?: NewTokensResponse | null;
  readonly initialFilter?: NewTokensFilter;
  readonly initialError?: string | null;
  readonly expandFirstGate?: boolean;
}

export function NewTokensScreen({
  initialData = null,
  initialFilter = "all",
  initialError = null,
  expandFirstGate = false,
}: NewTokensScreenProps) {
  const [filter, setFilter] = useState<NewTokensFilter>(initialFilter);
  const [data, setData] = useState<NewTokensResponse | null>(initialData);
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(initialData === null && initialError === null);
  const skippedInitial = useRef(false);

  const loadTokens = useCallback(async (activeFilter: NewTokensFilter, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/new-tokens?filter=${activeFilter}`, {
        headers: { accept: "application/json" },
        ...(signal !== undefined ? { signal } : {}),
      });
      const body = (await response.json().catch(() => null)) as
        | NewTokensResponse
        | ApiErrorEnvelope
        | null;
      if (!response.ok || body === null || !("tokens" in body)) {
        const msg =
          (body as ApiErrorEnvelope | null)?.error?.message ??
          "Unable to load newly discovered Solana pools right now.";
        setData(null);
        setError(msg);
        return;
      }
      setData(body);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setData(null);
      setError("Unable to reach the launchpad new-token feed.");
    } finally {
      setLoading(false);
    }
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

  const tokens = data?.tokens ?? [];
  const passCount = tokens.filter((t) => t.gates.grade === "pass").length;
  const cautionCount = tokens.filter((t) => t.gates.grade === "caution").length;
  const rejectCount = tokens.filter((t) => t.gates.grade === "reject").length;

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <div className={styles["titleRow"]}>
            <h1>New tokens</h1>
            <span className={styles["countPill"]}>
              {data ? `${data.total} listed` : loading ? "Scanning…" : "0 listed"}
            </span>
          </div>
          <p className={styles["lede"]}>
            Newly created Solana launchpad pools evaluated through fail-closed safety gates for mint
            and freeze authorities, Token-2022 extensions, liquidity, and holder concentration.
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
      ) : loading && data === null ? (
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
          {tokens.map((token, idx) => (
            <li key={`${token.mint}-${token.poolAddress}`} className={styles["tokenCard"]}>
              <div className={styles["tokenCardHead"]}>
                <div className={styles["tokenId"]}>
                  <div className={styles["tokenTitleRow"]}>
                    <span className={styles["tokenSymbol"]}>{token.symbol}</span>
                    {token.dex !== null ? <Badge tone="neutral">{token.dex}</Badge> : null}
                    <Badge tone="neutral">{PROGRAM_LABEL[token.program]}</Badge>
                  </div>
                  <span className={styles["tokenName"]}>{token.name}</span>
                  <span className={cx(styles["mono"], styles["muted"])}>
                    {shortAddress(token.mint)}
                  </span>
                </div>
              </div>

              <SafetyGateBadge token={token} defaultExpanded={expandFirstGate && idx === 0} />

              <dl className={styles["tokenMetrics"]}>
                <div className={styles["tokenMetric"]}>
                  <dt>Price</dt>
                  <dd>{formatDecimalUsd(token.priceUsd)}</dd>
                </div>
                <div className={styles["tokenMetric"]}>
                  <dt>Liquidity</dt>
                  <dd>{formatCompact(token.liquidityUsd)}</dd>
                </div>
                <div className={styles["tokenMetric"]}>
                  <dt>24h Volume</dt>
                  <dd>{formatCompact(token.volume24hUsd)}</dd>
                </div>
              </dl>

              {token.gates.reasons.length > 0 ? (
                <ul className={styles["reasonsList"]} aria-label="Safety gate reasons">
                  {token.gates.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              ) : null}

              <div className={styles["tokenLinks"]}>
                <span className={styles["muted"]}>
                  Top-10: {formatTop10Pct(token.top10HoldersPct)}
                </span>
                <div className={styles["linkRow"]}>
                  <ExternalLink href={tokenUrl(token.mint)} title="Inspect token mint on Solscan">
                    Solscan ↗
                  </ExternalLink>
                  <ExternalLink
                    href={poolUrl(token.poolAddress)}
                    title="Inspect liquidity pool on GeckoTerminal"
                  >
                    GeckoTerminal ↗
                  </ExternalLink>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className={styles["footNote"]}>
        New-pool discovery powered by GeckoTerminal API. Missing safety signals are shown as — and
        fail closed rather than passing silently.
      </p>
    </article>
  );
}
