"use client";

import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { Badge } from "../ui/Badge";
import { LeverageControl } from "./LeverageControl";
import styles from "./Markets.module.css";
import {
  formatDecimalUsd,
  formatFundingBps,
  formatImpactBps,
  formatSavingsBps,
  formatSignedDecimalUsd,
  parsePerpsPreviewError,
  perpTokenTradeTarget,
  venueLabel,
} from "./markets-model";
import type { ApiErrorEnvelope, PerpsPreviewError, PerpsPreviewResponse, PerpsSide } from "./types";

export interface PerpsPreviewPanelProps {
  readonly symbols: readonly string[];
  readonly selectedSymbol: string;
  readonly onSelectSymbol: (symbol: string) => void;
  readonly maxLeverage: number | null;
  readonly initialPreview?: PerpsPreviewResponse | null;
  readonly initialError?: PerpsPreviewError | null;
}

export function PerpsPreviewPanel({
  symbols,
  selectedSymbol,
  onSelectSymbol,
  maxLeverage,
  initialPreview = null,
  initialError = null,
}: PerpsPreviewPanelProps) {
  const sideGroupName = useId();
  const [side, setSide] = useState<PerpsSide>("long");
  const [collateralUsd, setCollateralUsd] = useState("250");
  const [leverage, setLeverage] = useState(5);
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState<PerpsPreviewResponse | null>(initialPreview);
  const [error, setError] = useState<PerpsPreviewError | null>(initialError);

  const symbolChoices =
    symbols.length > 0 ? symbols : [selectedSymbol !== "" ? selectedSymbol : "SOL"];
  const activeSymbol = symbolChoices.includes(selectedSymbol)
    ? selectedSymbol
    : (symbolChoices[0] ?? "SOL");
  const tradeTarget = perpTokenTradeTarget(activeSymbol, leverage);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = collateralUsd.trim();
    if (!/^(0|[1-9]\d*)(\.\d+)?$/.test(trimmed)) {
      setPreview(null);
      setError({
        kind: "invalid",
        code: "invalid_collateral",
        title: "Check collateral amount",
        message: "Enter a positive decimal USD amount such as 250 or 100.50.",
      });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/perps/preview", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          symbol: activeSymbol,
          side,
          collateralUsd: trimmed,
          leverage,
        }),
      });
      const body = (await response.json().catch(() => null)) as
        | PerpsPreviewResponse
        | ApiErrorEnvelope
        | null;

      if (!response.ok || body === null || !("previews" in body)) {
        setPreview(null);
        setError(parsePerpsPreviewError(response.status, body as ApiErrorEnvelope | null));
        return;
      }
      setPreview(body);
    } catch {
      setPreview(null);
      setError({
        kind: "unavailable",
        code: "upstream_unavailable",
        title: "Preview unavailable",
        message: "Unable to reach the perps preview endpoint right now.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className={styles["previewPanel"]} aria-label="Perps order preview">
      <div className={styles["panelHead"]}>
        <h2>Order preview</h2>
        <p className={styles["panelSub"]}>
          Compare ranked venue entry, fees, 24h carry, liquidation, and guardrails before trading.
        </p>
      </div>

      <form className={styles["form"]} onSubmit={handleSubmit}>
        <div className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Direction</span>
          <div className={styles["sideToggle"]} role="radiogroup" aria-label="Order direction">
            <label
              className={cx(styles["sideBtn"], side === "long" && styles["sideBtnLongActive"])}
            >
              <input
                type="radio"
                name={sideGroupName}
                value="long"
                checked={side === "long"}
                className={styles["srOnly"]}
                onChange={() => setSide("long")}
              />
              <span>Long</span>
            </label>
            <label
              className={cx(styles["sideBtn"], side === "short" && styles["sideBtnShortActive"])}
            >
              <input
                type="radio"
                name={sideGroupName}
                value="short"
                checked={side === "short"}
                className={styles["srOnly"]}
                onChange={() => setSide("short")}
              />
              <span>Short</span>
            </label>
          </div>
        </div>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Market</span>
          <select
            className={styles["select"]}
            value={activeSymbol}
            onChange={(event) => onSelectSymbol(event.target.value)}
            aria-label="Perps market symbol"
          >
            {symbolChoices.map((sym) => (
              <option key={sym} value={sym}>
                {sym}-PERP
              </option>
            ))}
          </select>
        </label>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>
            <span>Collateral (USD)</span>
            <span className={styles["muted"]}>Decimal string</span>
          </span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className={styles["input"]}
            value={collateralUsd}
            onChange={(event) => setCollateralUsd(event.target.value)}
            placeholder="250"
          />
        </label>

        <div className={styles["field"]}>
          <span className={styles["fieldLabel"]}>
            <span>Leverage</span>
            {maxLeverage !== null ? (
              <span className={styles["muted"]}>Venue max {maxLeverage}x</span>
            ) : null}
          </span>
          <LeverageControl
            value={leverage}
            onChange={setLeverage}
            maxLeverage={maxLeverage}
            disabled={submitting}
          />
        </div>

        <button type="submit" className={styles["primaryBtn"]} disabled={submitting}>
          {submitting ? "Checking venues…" : "Preview across venues"}
        </button>

        {tradeTarget !== null ? (
          <Link href={tradeTarget.href} className={styles["tradeDeepLink"]}>
            Trade on /t/{tradeTarget.tokenSymbol} →
          </Link>
        ) : null}
      </form>

      {error !== null ? (
        <div
          role="alert"
          className={cx(
            styles["notice"],
            error.kind === "disabled" ? styles["noticeWarn"] : styles["noticeDanger"],
          )}
        >
          <span className={styles["noticeTitle"]}>{error.title}</span>
          <p className={styles["noticeBody"]}>{error.message}</p>
        </div>
      ) : null}

      {preview !== null && preview.previews.length > 0 ? (
        <ol className={styles["previewList"]} aria-label="Ranked venue previews">
          {preview.previews.map((item, idx) => {
            const savings = idx === 0 ? formatSavingsBps(item.savingsBpsVsNext) : null;
            const feeText = item.estimatedFeeUsd ?? item.estFeeUsd;
            const fundingBps = item.fundingHourlyBps ?? item.fundingRateHourlyBps;
            return (
              <li key={item.venue} className={styles["previewCard"]}>
                <div className={styles["previewCardTop"]}>
                  <span className={styles["venueName"]}>{venueLabel(item.venue)}</span>
                  <div className={styles["previewBadges"]}>
                    <Badge tone={idx === 0 ? "positive" : "neutral"}>
                      {idx === 0 ? "#1 Best entry" : `Rank #${idx + 1}`}
                    </Badge>
                    {savings !== null ? <Badge tone="positive">{savings}</Badge> : null}
                  </div>
                </div>
                <dl className={styles["previewMetrics"]}>
                  <div className={styles["previewMetric"]}>
                    <dt>Notional</dt>
                    <dd>{formatDecimalUsd(item.sizeUsd)}</dd>
                  </div>
                  <div className={styles["previewMetric"]}>
                    <dt>Entry price</dt>
                    <dd>{formatDecimalUsd(item.entryPriceUsd)}</dd>
                  </div>
                  <div className={styles["previewMetric"]}>
                    <dt>Est. liquidation</dt>
                    <dd>{formatDecimalUsd(item.estLiquidationPriceUsd)}</dd>
                  </div>
                  <div className={styles["previewMetric"]}>
                    <dt>Est. opening fee</dt>
                    <dd>{formatDecimalUsd(feeText)}</dd>
                  </div>
                  <div className={styles["previewMetric"]}>
                    <dt>24h carry</dt>
                    <dd>{formatSignedDecimalUsd(item.carry24hUsd)}</dd>
                  </div>
                  <div className={styles["previewMetric"]}>
                    <dt>Hourly funding</dt>
                    <dd>{formatFundingBps(fundingBps)}</dd>
                  </div>
                  <div className={styles["previewMetric"]}>
                    <dt>Price impact</dt>
                    <dd>{formatImpactBps(item.priceImpactBps)}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ol>
      ) : null}

      {preview !== null && preview.refusals.length > 0 ? (
        <ul className={styles["refusalList"]} aria-label="Venue guardrail refusals">
          {preview.refusals.map((refusal) => (
            <li key={`${refusal.venue}-${refusal.code}`} className={styles["refusalItem"]}>
              <span className={styles["venueName"]}>{venueLabel(refusal.venue)}</span>
              <span className={styles["muted"]}>{refusal.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
