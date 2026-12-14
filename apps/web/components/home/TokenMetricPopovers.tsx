"use client";

import { type EnrichedToken, formatCompact, formatPct, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { formatDecimalUsd } from "../markets/markets-model";
import styles from "./CellHoverPopover.module.css";

function sourceAgeLabel(token: EnrichedToken): string {
  const src = token.launchpad != null ? "GeckoTerminal" : "CoinGecko Pro";
  if (token.observedAt === null) return src;
  const ageSec = Math.max(0, Math.floor((Date.now() - token.observedAt) / 1000));
  if (ageSec < 60) return `${src} · just now`;
  if (ageSec < 3600) return `${src} · ${Math.floor(ageSec / 60)}m ago`;
  return `${src} · ${Math.floor(ageSec / 3600)}h ago`;
}

function ratioText(num: number | null, den: number | null, suffix = "x"): string {
  if (num === null || den === null || den <= 0) return "—";
  const ratio = num / den;
  if (!Number.isFinite(ratio)) return "—";
  return suffix === "%" ? `${(ratio * 100).toFixed(2)}%` : `${ratio.toFixed(2)}x`;
}

function pctTone(v: number | null): string | undefined {
  if (v === null) return undefined;
  if (v > 0) return styles["pos"];
  if (v < 0) return styles["neg"];
  return undefined;
}

/** Price column hover breakdown: exact spot price, 24h High/Low visual range, and source/age. */
export function PricePopover({ token }: { readonly token: EnrichedToken }) {
  const priceText = token.launchpad
    ? formatDecimalUsd(token.launchpad.priceUsd)
    : formatUsd(token.priceUsd);
  const lo = token.low24hUsd;
  const hi = token.high24hUsd;
  const cur = token.priceUsd;
  const pct =
    lo !== null && hi !== null && cur !== null && hi > lo
      ? Math.max(0, Math.min(100, ((cur - lo) / (hi - lo)) * 100))
      : null;

  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>Spot Price</span>
        <span className={styles["headline"]}>{priceText}</span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>24h Low</span>
          <span className={styles["statVal"]}>{formatUsd(lo)}</span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>24h High</span>
          <span className={styles["statVal"]}>{formatUsd(hi)}</span>
        </div>
        {pct !== null ? (
          <svg className={styles["rangeSvg"]} viewBox="0 0 120 12" aria-hidden="true">
            <rect x="0" y="4" width="120" height="4" rx="2" className={styles["rangeTrack"]} />
            <rect x="0" y="4" width={pct * 1.2} height="4" rx="2" className={styles["rangeFill"]} />
            <circle
              cx={Math.max(4, Math.min(116, pct * 1.2))}
              cy="6"
              r="4"
              className={styles["rangeDot"]}
            />
          </svg>
        ) : null}
      </div>
      <p className={styles["desc"]}>
        Observed USD reference price for {token.symbol}. Executable swap quotes are fetched live
        across active Solana venues on trade.
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>{sourceAgeLabel(token)}</span>
      </div>
    </>
  );
}

/** 24h% column hover breakdown: rolling 1h, 24h, and 7d price performance. */
export function ChangePopover({ token }: { readonly token: EnrichedToken }) {
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>Price Change</span>
        <span className={cx(styles["headline"], pctTone(token.change24hPct))}>
          {formatPct(token.change24hPct)}
        </span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>1h change</span>
          <span className={cx(styles["statVal"], pctTone(token.change1hPct))}>
            {formatPct(token.change1hPct)}
          </span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>24h change</span>
          <span className={cx(styles["statVal"], pctTone(token.change24hPct))}>
            {formatPct(token.change24hPct)}
          </span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>7d change</span>
          <span className={cx(styles["statVal"], pctTone(token.change7dPct))}>
            {formatPct(token.change7dPct)}
          </span>
        </div>
      </div>
      <p className={styles["desc"]}>
        Rolling percentage price change across 1-hour, 24-hour, and 7-day windows. Missing intervals
        stay — instead of guessing.
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>{sourceAgeLabel(token)}</span>
      </div>
    </>
  );
}

/** Market Cap / FDV column hover breakdown: category, token program, and turnover ratio. */
export function MarketCapPopover({ token }: { readonly token: EnrichedToken }) {
  const isFdv = token.launchpad != null;
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>{isFdv ? "Fully Diluted Value" : "Market Cap"}</span>
        <span className={styles["headline"]}>{formatCompact(token.marketCapUsd)}</span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Category</span>
          <span className={styles["statVal"]}>{token.categoryLabel}</span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Token program</span>
          <span className={styles["statVal"]}>
            {token.program === "token-2022" ? "Token-2022" : "SPL Token"}
          </span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>24h Vol / {isFdv ? "FDV" : "MCap"}</span>
          <span className={styles["statVal"]}>
            {ratioText(token.volume24hUsd, token.marketCapUsd, "%")}
          </span>
        </div>
      </div>
      <p className={styles["desc"]}>
        {isFdv
          ? "Total token supply multiplied by current pool price for this newly launched token."
          : "Circulating supply multiplied by current USD price."}
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>{sourceAgeLabel(token)}</span>
      </div>
    </>
  );
}

/** 24h Volume column hover breakdown: spot volume, volume delta, and Vol/Liq turnover. */
export function VolumePopover({ token }: { readonly token: EnrichedToken }) {
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>24h Volume</span>
        <span className={styles["headline"]}>{formatCompact(token.volume24hUsd)}</span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>24h Volume Δ</span>
          <span className={cx(styles["statVal"], pctTone(token.volumeChange24hPct))}>
            {formatPct(token.volumeChange24hPct)}
          </span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Vol / Liquidity</span>
          <span className={styles["statVal"]}>
            {ratioText(token.volume24hUsd, token.liquidityUsd, "x")}
          </span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Vol / Market cap</span>
          <span className={styles["statVal"]}>
            {ratioText(token.volume24hUsd, token.marketCapUsd, "%")}
          </span>
        </div>
      </div>
      <p className={styles["desc"]}>
        Total USD value traded over the past 24 hours. High Vol/Liquidity signals active orderflow.
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>{sourceAgeLabel(token)}</span>
      </div>
    </>
  );
}
