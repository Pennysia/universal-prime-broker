"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import type { PortfolioHolding } from "../pages/portfolio-math";
import {
  computeHistoricalPosition,
  describeHistoryReason,
  fetchHistoricalSnapshot,
  formatSignedDelta,
  type HistoricalSnapshotWire,
  isFutureIsoDate,
  isoDateDaysAgo,
  isoToDdMmYyyy,
} from "./HistoricalValuationLookup.helpers";
import styles from "./HistoricalValuationLookup.module.css";

export interface HistoricalValuationLookupProps {
  readonly holdings: readonly PortfolioHolding[];
  readonly nowMs?: number;
  readonly defaultDateIso?: string;
  readonly initialSnapshot?: HistoricalSnapshotWire | null;
  readonly fetchFn?: typeof fetch;
}

/** Compact historical date price & implied position valuation card for `/portfolio`. */
export function HistoricalValuationLookup(props: HistoricalValuationLookupProps) {
  const { holdings, nowMs = 0, defaultDateIso, initialSnapshot = null, fetchFn } = props;

  const heldMints = useMemo(() => new Set(holdings.map((h) => h.token.mint)), [holdings]);
  const catalogOptions = useMemo(
    () => REVIEWED_TOKENS.filter((t) => !heldMints.has(t.mint)),
    [heldMints],
  );

  const defaultKey = holdings[0]?.token.symbol ?? REVIEWED_TOKENS[0]?.symbol ?? "SOL";
  const [selectedKey, setSelectedKey] = useState<string>(defaultKey);
  const [userPicked, setUserPicked] = useState(false);

  const initialDate = defaultDateIso ?? (nowMs > 0 ? isoDateDaysAgo(nowMs, 30) : "");
  const [dateIso, setDateIso] = useState<string>(initialDate);
  const [maxDateIso, setMaxDateIso] = useState<string>(nowMs > 0 ? isoDateDaysAgo(nowMs, 0) : "");

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<HistoricalSnapshotWire | null>(initialSnapshot);
  const [snapshotKey, setSnapshotKey] = useState<string>(defaultKey);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!userPicked && holdings[0] !== undefined) {
      setSelectedKey(holdings[0].token.symbol);
    }
  }, [holdings, userPicked]);

  useEffect(() => {
    const refNow = nowMs > 0 ? nowMs : Date.now();
    setMaxDateIso(isoDateDaysAgo(refNow, 0));
    setDateIso((prev) => (prev.length > 0 ? prev : isoDateDaysAgo(refNow, 30)));
    return () => {
      abortRef.current?.abort();
    };
  }, [nowMs]);

  const holdingForSnapshot = useMemo(() => {
    const target = snapshotKey.toUpperCase();
    return holdings.find((h) => h.token.symbol.toUpperCase() === target) ?? null;
  }, [holdings, snapshotKey]);

  const position = useMemo(
    () =>
      snapshot !== null ? computeHistoricalPosition(holdingForSnapshot, snapshot.priceUsd) : null,
    [holdingForSnapshot, snapshot],
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ddMmYyyy = isoToDdMmYyyy(dateIso);
    if (ddMmYyyy === null) {
      setErrorMsg("Enter a valid calendar date (2009 or later).");
      return;
    }
    const refNow = nowMs > 0 ? nowMs : Date.now();
    if (isFutureIsoDate(dateIso, refNow)) {
      setErrorMsg("Historical date cannot be in the future.");
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setErrorMsg(null);

    const res = await fetchHistoricalSnapshot(selectedKey, ddMmYyyy, fetchFn, ctrl.signal);
    if (ctrl.signal.aborted) return;
    setLoading(false);
    if (!res.ok) {
      if (res.message !== "aborted") setErrorMsg(res.message);
      return;
    }
    setSnapshot(res.data);
    setSnapshotKey(selectedKey);
  }

  return (
    <section className={styles["card"]} aria-label="Historical date valuation lookup">
      <div className={styles["head"]}>
        <h2 className={styles["title"]}>Historical Date Valuation</h2>
        <span className={styles["sub"]}>
          Daily snapshot via CoinGecko API · compare any past date against live value
        </span>
      </div>

      <form className={styles["form"]} onSubmit={handleSubmit}>
        <label className={styles["field"]}>
          <span className={styles["label"]}>Token</span>
          <select
            className={styles["control"]}
            value={selectedKey}
            onChange={(e) => {
              setSelectedKey(e.target.value);
              setUserPicked(true);
            }}
            aria-label="Token for historical lookup"
          >
            {holdings.length > 0 ? (
              <optgroup label="Your holdings">
                {holdings.map((h) => (
                  <option key={h.token.mint} value={h.token.symbol}>
                    {h.token.symbol} — {h.token.name} ({h.balanceText})
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="Reviewed catalog">
              {catalogOptions.map((t) => (
                <option key={t.mint} value={t.symbol}>
                  {t.symbol} — {t.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <label className={styles["fieldDate"]}>
          <span className={styles["label"]}>Date (UTC)</span>
          <input
            type="date"
            className={styles["control"]}
            value={dateIso}
            min="2009-01-03"
            max={maxDateIso || undefined}
            onChange={(e) => setDateIso(e.target.value)}
            aria-label="Historical date"
            required
          />
        </label>

        <button type="submit" className={styles["submitBtn"]} disabled={loading}>
          {loading ? "Looking up…" : "Look up"}
        </button>
      </form>

      {errorMsg !== null ? (
        <p className={styles["notice"]} role="alert">
          {errorMsg}
        </p>
      ) : null}

      {snapshot !== null ? (
        <div className={styles["resultBox"]}>
          <div className={styles["resultMeta"]}>
            <span className={styles["resultToken"]}>
              {snapshot.symbol ?? snapshotKey} · {snapshot.date}
            </span>
            <span>Source: CoinGecko API</span>
          </div>

          {snapshot.priceUsd === null ? (
            <p className={styles["notice"]} role="status">
              {describeHistoryReason(snapshot.reason)}
            </p>
          ) : null}

          <dl className={styles["kpiGrid"]}>
            <div className={styles["kpi"]}>
              <dt className={styles["kpiLabel"]}>Historical price</dt>
              <dd className={styles["kpiVal"]}>{formatUsd(snapshot.priceUsd)}</dd>
            </div>
            <div className={styles["kpi"]}>
              <dt className={styles["kpiLabel"]}>Market cap</dt>
              <dd className={styles["kpiVal"]}>{formatCompact(snapshot.marketCapUsd)}</dd>
            </div>
            <div className={styles["kpi"]}>
              <dt className={styles["kpiLabel"]}>24h volume</dt>
              <dd className={styles["kpiVal"]}>{formatCompact(snapshot.volume24hUsd)}</dd>
            </div>
          </dl>

          {holdingForSnapshot !== null && position !== null ? (
            <dl className={styles["positionGrid"]}>
              <div className={styles["kpi"]}>
                <dt className={styles["kpiLabel"]}>Held quantity</dt>
                <dd className={styles["kpiVal"]}>{holdingForSnapshot.balanceText}</dd>
              </div>
              <div className={styles["kpi"]}>
                <dt className={styles["kpiLabel"]}>Value on {snapshot.date}</dt>
                <dd className={styles["kpiVal"]}>{formatUsd(position.historicalValueUsd)}</dd>
              </div>
              <div className={styles["kpi"]}>
                <dt className={styles["kpiLabel"]}>Current value</dt>
                <dd className={styles["kpiVal"]}>{formatUsd(position.currentValueUsd)}</dd>
              </div>
              <div className={styles["kpi"]}>
                <dt className={styles["kpiLabel"]}>Change vs date</dt>
                <dd
                  className={cx(
                    styles["kpiVal"],
                    position.deltaUsd !== null && position.deltaUsd >= 0 && styles["pos"],
                    position.deltaUsd !== null && position.deltaUsd < 0 && styles["neg"],
                  )}
                >
                  {formatSignedDelta(position.deltaUsd, position.deltaPct)}
                </dd>
              </div>
            </dl>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
