"use client";

import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
import { formatFundingHourlyPct, formatMaxLeverageBadge } from "../../lib/perps/token-perps";
import { tokenPath } from "../../lib/providers/catalog";
import { eligibleProvidersForToken } from "../../lib/providers/token-eligibility";
import { cx } from "../../lib/ui/cx";
import { formatDecimalUsd } from "../markets/markets-model";
import type { LaunchpadToken } from "../markets/types";
import {
  formatDexName,
  formatLaunchpadAge,
  LAUNCHPAD_GATE_CLASS,
  LAUNCHPAD_GATE_LABEL,
  launchpadGateCounts,
} from "../pages/explore-launchpad";
import { BuyFlowBar } from "../ui/BuyFlowBar";
import { ProviderLogoStack } from "../ui/ProviderLogoStack";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { BookmarkButton } from "./BookmarkButton";
import styles from "./TokenList.module.css";
import { TokenListHeader } from "./TokenListHeader";
import { TokenMetricCell, type TokenMetricKind } from "./TokenMetricCell";
import {
  type ListColumnSort,
  type ListSortKey,
  nextListSort,
  sortTokensByColumn,
} from "./token-list-sort";

export { type ListColumnSort, type ListSortKey, nextListSort, sortTokensByColumn };
export const LIST_DOT_GRID = { cols: 60, rows: 16, scale: 0.58 } as const;

export interface TokenListProps {
  readonly tokens: readonly EnrichedToken[];
  readonly totalCount?: number;
  readonly sort?: ListColumnSort | null;
  readonly onSort?: (key: ListSortKey) => void;
  readonly activeProviders?: readonly ProviderId[] | null;
  readonly onInspectSafety?: (token: LaunchpadToken) => void;
}

function MetricTd({
  metric,
  token,
  href,
  cls,
  activeProviders,
  children,
}: {
  readonly metric: TokenMetricKind;
  readonly token: EnrichedToken;
  readonly href: string;
  readonly cls?: string | undefined;
  readonly activeProviders?: readonly ProviderId[] | null;
  readonly children: React.ReactNode;
}) {
  return (
    <span className={cx(styles["end"], cls)}>
      <TokenMetricCell
        metric={metric}
        token={token}
        href={href}
        activeProviders={activeProviders ?? null}
      >
        {children}
      </TokenMetricCell>
    </span>
  );
}

/** 14-column sortable market list with interactive hover popovers, OI/Funding, and leverage badges. */
export function TokenList({
  tokens,
  totalCount,
  sort = null,
  onSort,
  activeProviders = null,
  onInspectSafety,
}: TokenListProps) {
  const hasLaunchpad = tokens.some((t) => t.launchpad != null);
  const rankTotal = totalCount ?? tokens.length;
  const reverseRank = sort?.key === "rank" && sort.dir === "desc";
  return (
    <div className={styles["list"]}>
      <TokenListHeader hasLaunchpad={hasLaunchpad} sort={sort} onSort={onSort} />

      <ol className={styles["rows"]}>
        {tokens.map((token, idx) => {
          const isVerified = token.verified !== false;
          const launchpad = token.launchpad ?? null;
          const href = isVerified ? tokenPath(token.symbol) : tokenPath(token.mint);
          const counts = launchpad ? launchpadGateCounts(launchpad) : null;
          const priceText =
            launchpad !== null ? formatDecimalUsd(launchpad.priceUsd) : formatUsd(token.priceUsd);
          const subtitle =
            launchpad !== null
              ? `${token.name} · ${formatDexName(launchpad.dex)} · ${formatLaunchpadAge(launchpad.createdAt, launchpad.observedAt)}`
              : token.name;
          const eligible = eligibleProvidersForToken(token, activeProviders);
          const maxLev = formatMaxLeverageBadge(token.perps);
          const oiUsd = token.perps?.totalOpenInterestUsd ?? null;
          const fundingBps = token.perps?.fundingRateHourlyBps ?? null;
          const sparkValues =
            token.sparkline24h && token.sparkline24h.length >= 2
              ? token.sparkline24h
              : token.sparkline7d;
          const hasSpark = sparkValues !== null && sparkValues.length >= 2;
          const fundingClass =
            fundingBps === null || Math.abs(fundingBps) < 0.005
              ? styles["muted"]
              : fundingBps > 0
                ? styles["fundingPos"]
                : styles["fundingNeg"];

          return (
            <li key={token.mint} className={styles["item"]}>
              <div className={cx(styles["row"], styles["launchpadRow"])}>
                <Link
                  href={href}
                  className={styles["rowOverlayLink"]}
                  aria-label={`${token.name} (${token.symbol})`}
                  prefetch={false}
                />
                <span className={styles["bookmarkSlot"]} aria-hidden="true" />
                <span className={styles["token"]}>
                  <span className={styles["tokenLead"]}>
                    <TokenLogo
                      url={token.logoUrl}
                      mint={token.mint}
                      symbol={token.symbol}
                      size={32}
                    />
                  </span>
                  {hasSpark ? (
                    <DotSpark
                      values={sparkValues}
                      change={token.change24hPct}
                      size="mini"
                      grid={LIST_DOT_GRID}
                      className={styles["tokenSpark"] ?? ""}
                      label={`24-hour trend for ${token.name}`}
                    />
                  ) : null}
                  <span className={cx(styles["names"], hasSpark && styles["namesOverSpark"])}>
                    <span className={styles["symRow"]}>
                      <span className={styles["sym"]}>
                        <span className={cx(styles["muted"], styles["num"], styles["rank"])}>
                          {reverseRank ? rankTotal - idx : idx + 1}.
                        </span>
                        {token.symbol}
                      </span>
                      {maxLev !== null ? (
                        <span
                          className={styles["levBadge"]}
                          title={`Up to ${maxLev} perpetual leverage`}
                        >
                          {maxLev}
                        </span>
                      ) : null}
                      {isVerified ? (
                        // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                        <img
                          className={styles["verified"]}
                          src="/brand/verified-badge.png"
                          width={17}
                          height={17}
                          alt="Verified"
                        />
                      ) : null}
                    </span>
                    <span className={styles["name"]} title={subtitle}>
                      {subtitle}
                    </span>
                  </span>
                </span>
                <MetricTd
                  metric="price"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["price"])}
                >
                  {priceText}
                </MetricTd>
                {launchpad !== null && counts !== null ? (
                  <span className={styles["end"]}>
                    <button
                      type="button"
                      className={cx(
                        styles["gateBtn"],
                        styles[LAUNCHPAD_GATE_CLASS[launchpad.gates.grade]],
                      )}
                      aria-label={`Inspect safety research for ${token.symbol}`}
                      onClick={() => onInspectSafety?.(launchpad)}
                    >
                      {LAUNCHPAD_GATE_LABEL[launchpad.gates.grade]} {counts.passed}/{counts.total}
                    </button>
                  </span>
                ) : (
                  <MetricTd metric="change" token={token} href={href} cls={styles["num"]}>
                    <ChangeBadge
                      value={token.change24hPct}
                      variant="arrow"
                      className={styles["change"] ?? ""}
                    />
                  </MetricTd>
                )}
                <MetricTd
                  metric="mcap"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["hideMd"])}
                >
                  {formatCompact(token.marketCapUsd)}
                </MetricTd>
                <MetricTd
                  metric="volume"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["hideMd"])}
                >
                  {formatCompact(token.volume24hUsd)}
                </MetricTd>
                <MetricTd
                  metric="liquidity"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["hideMd"])}
                >
                  {formatCompact(token.liquidityUsd)}
                </MetricTd>
                <MetricTd
                  metric="openInterest"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["hideMd"])}
                >
                  {oiUsd === null ? (
                    <span className={styles["muted"]}>—</span>
                  ) : (
                    formatCompact(oiUsd)
                  )}
                </MetricTd>
                <MetricTd
                  metric="funding"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["hideMd"])}
                >
                  <span className={fundingClass}>{formatFundingHourlyPct(fundingBps)}</span>
                </MetricTd>
                <MetricTd
                  metric="buyFlow"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["hideMd"], styles["hideLg"])}
                >
                  <BuyFlowBar pct={token.buySharePct} />
                </MetricTd>
                <MetricTd
                  metric="holders"
                  token={token}
                  href={href}
                  cls={cx(styles["num"], styles["hideMd"], styles["hideLg"])}
                >
                  {formatCompactCount(token.holders)}
                </MetricTd>
                <MetricTd
                  metric="providers"
                  token={token}
                  href={href}
                  cls={cx(styles["hideMd"], styles["hideLg"])}
                  activeProviders={activeProviders}
                >
                  <ProviderLogoStack providers={eligible.ordered} />
                </MetricTd>
              </div>
              <BookmarkButton
                mint={token.mint}
                symbol={token.symbol}
                className={styles["bookmark"]}
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
