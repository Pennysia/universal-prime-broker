"use client";

import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import { useState } from "react";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { PROVIDER_PROFILES, tokenPath } from "../../lib/providers/catalog";
import { eligibleProvidersForToken } from "../../lib/providers/token-eligibility";
import { cx } from "../../lib/ui/cx";
import { poolUrl, shortAddress, tokenUrl } from "../../lib/ui/links";
import { formatTop10Pct } from "../markets/markets-model";
import { ProviderLogo } from "../ui/ProviderLogo";
import styles from "./CellHoverPopover.module.css";

const PROVIDER_NAME = new Map<ProviderId, string>(PROVIDER_PROFILES.map((p) => [p.id, p.name]));

function ratioText(num: number | null, den: number | null, suffix = "x"): string {
  if (num === null || den === null || den <= 0) return "—";
  const ratio = num / den;
  if (!Number.isFinite(ratio)) return "—";
  return suffix === "%" ? `${(ratio * 100).toFixed(2)}%` : `${ratio.toFixed(2)}x`;
}

function CopyAddressBtn({ address, label }: { readonly address: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles["actionBtn"]}
      onClick={() => {
        if (typeof navigator === "undefined" || !navigator.clipboard) return;
        void navigator.clipboard.writeText(address).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      {copied ? "Copied!" : `${label}: ${shortAddress(address, 6)}`}
    </button>
  );
}

/** Buy Flow column hover breakdown: buy/sell ratio bar, flow bias, and on-chain pool source. */
export function BuyFlowPopover({ token }: { readonly token: EnrichedToken }) {
  const buy =
    token.buySharePct !== null ? Math.max(0, Math.min(100, Math.round(token.buySharePct))) : null;
  const sell = buy !== null ? 100 - buy : null;
  const bias =
    buy === null
      ? "No pool swap flow yet"
      : buy >= 55
        ? "Net buying pressure"
        : buy <= 45
          ? "Net selling pressure"
          : "Balanced buy/sell flow";
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>24h Buy Flow</span>
        <span className={styles["headline"]}>{buy !== null ? `${buy}% Buys` : "—"}</span>
      </div>
      {buy !== null && sell !== null ? (
        <div className={styles["rows"]}>
          <svg
            className={styles["flowSvg"]}
            viewBox="0 0 100 8"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <rect x="0" y="0" width={buy} height="8" className={styles["buyBar"]} />
            <rect x={buy} y="0" width={sell} height="8" className={styles["sellBar"]} />
          </svg>
          <div className={styles["statRow"]}>
            <span className={styles["pos"]}>Buys {buy}%</span>
            <span className={styles["neg"]}>Sells {sell}%</span>
          </div>
          {token.buyVolume24hUsd != null && token.sellVolume24hUsd != null ? (
            <div className={styles["statRow"]}>
              <span className={styles["statKey"]}>24h DEX Buy / Sell</span>
              <span className={styles["statVal"]}>
                {formatCompact(token.buyVolume24hUsd)} / {formatCompact(token.sellVolume24hUsd)}
              </span>
            </div>
          ) : null}
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Orderflow bias</span>
            <span className={styles["statVal"]}>{bias}</span>
          </div>
        </div>
      ) : null}
      <p className={styles["desc"]}>
        Share of 24-hour Solana DEX swap volume (USD) that was buy-side across aggregated pools.
        Tokens under $10K 24h DEX volume show —.
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>Jupiter Token API v2</span>
      </div>
    </>
  );
}

/** Liquidity column hover breakdown: pool reserves, depth ratios, copyable pool, and GeckoTerminal link. */
export function LiquidityPopover({ token }: { readonly token: EnrichedToken }) {
  const poolHref = token.referencePool ? poolUrl(token.referencePool) : null;
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>Pool Liquidity</span>
        <span className={styles["headline"]}>{formatCompact(token.liquidityUsd)}</span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Liquidity / MCap</span>
          <span className={styles["statVal"]}>
            {ratioText(token.liquidityUsd, token.marketCapUsd, "%")}
          </span>
        </div>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>24h Vol / Liq</span>
          <span className={styles["statVal"]}>
            {ratioText(token.volume24hUsd, token.liquidityUsd, "x")}
          </span>
        </div>
      </div>
      {token.referencePool ? (
        <div className={styles["actions"]}>
          <CopyAddressBtn address={token.referencePool} label="Pool" />
          {poolHref ? (
            <a
              href={poolHref}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["actionBtn"]}
            >
              GeckoTerminal ↗
            </a>
          ) : null}
        </div>
      ) : null}
      <p className={styles["desc"]}>
        Aggregated Solana on-chain USD liquidity depth. For liquid staking tokens (LSTs), this
        includes the underlying stake-pool reserve.
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>Jupiter Token API v2</span>
      </div>
    </>
  );
}

/** Holders column hover breakdown: exact holder count, program, copyable mint, and Solscan link. */
export function HoldersPopover({ token }: { readonly token: EnrichedToken }) {
  const exact = token.holders !== null ? Math.round(token.holders).toLocaleString("en-US") : "—";
  const explorerHref = tokenUrl(token.mint);
  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>On-chain Holders</span>
        <span className={styles["headline"]}>{exact}</span>
      </div>
      <div className={styles["rows"]}>
        <div className={styles["statRow"]}>
          <span className={styles["statKey"]}>Program</span>
          <span className={styles["statVal"]}>
            {token.program === "token-2022" ? "Token-2022" : "SPL Token"}
          </span>
        </div>
        {token.launchpad ? (
          <div className={styles["statRow"]}>
            <span className={styles["statKey"]}>Top-10 share</span>
            <span className={styles["statVal"]}>
              {formatTop10Pct(token.launchpad.top10HoldersPct)}
            </span>
          </div>
        ) : null}
      </div>
      <div className={styles["actions"]}>
        <CopyAddressBtn address={token.mint} label="Mint" />
        {explorerHref ? (
          <a
            href={explorerHref}
            target="_blank"
            rel="noopener noreferrer"
            className={styles["actionBtn"]}
          >
            Solscan ↗
          </a>
        ) : null}
      </div>
      <p className={styles["desc"]}>
        Unique Solana wallet addresses currently holding a non-zero balance of {token.symbol}.
      </p>
      <div className={styles["foot"]}>
        <span>Source</span>
        <span>Jupiter / Solana on-chain</span>
      </div>
    </>
  );
}

function VenueGroup({
  label,
  ids,
}: {
  readonly label: string;
  readonly ids: readonly ProviderId[];
}) {
  if (ids.length === 0) return null;
  const shown = ids.slice(0, 8);
  const rest = ids.length - shown.length;
  return (
    <div className={styles["group"]}>
      <span className={styles["groupLabel"]}>
        {label} ({ids.length})
      </span>
      <div className={styles["chipList"]}>
        {shown.map((id) => (
          <span key={id} className={styles["venueChip"]}>
            <ProviderLogo provider={id} label={PROVIDER_NAME.get(id) ?? id} size={20} />
            <span>{PROVIDER_NAME.get(id) ?? id}</span>
          </span>
        ))}
        {rest > 0 ? <span className={styles["venueChip"]}>+{rest} more</span> : null}
      </div>
    </div>
  );
}

/** Providers column hover breakdown: token-specific eligible venues grouped by type + trade CTA. */
export function ProvidersPopover({
  token,
  activeProviders,
}: {
  readonly token: EnrichedToken;
  readonly activeProviders: readonly ProviderId[] | null;
}) {
  const match = eligibleProvidersForToken(token, activeProviders);
  const tradeHref = token.verified === false ? tokenPath(token.mint) : tokenPath(token.symbol);

  return (
    <>
      <div className={styles["head"]}>
        <span className={styles["title"]}>Eligible Routing Venues</span>
        <span className={styles["headline"]}>{match.ordered.length} active</span>
      </div>
      <p className={styles["desc"]}>{match.routingNote}</p>
      {match.confirmedDex !== null ? (
        <VenueGroup label="Confirmed live pool" ids={[match.confirmedDex]} />
      ) : null}
      <VenueGroup label="Specialty venues" ids={match.specialty} />
      <VenueGroup label="Aggregators & RFQs" ids={match.aggregators} />
      {match.confirmedDex === null ? (
        <VenueGroup label="Direct on-chain AMMs" ids={match.directAmms} />
      ) : null}
      <div className={styles["actions"]}>
        <Link
          href={tradeHref}
          className={cx(styles["actionBtn"], styles["primaryAction"])}
          prefetch={false}
        >
          Compare live quotes →
        </Link>
        <Link href="/explore?tab=providers" className={styles["actionBtn"]} prefetch={false}>
          All providers
        </Link>
      </div>
      <div className={styles["foot"]}>
        <span>Registry</span>
        <span>Live quotes fetched on trade (no spam)</span>
      </div>
    </>
  );
}
