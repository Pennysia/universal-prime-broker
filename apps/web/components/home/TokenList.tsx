"use client";

import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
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
import { SortTriangles } from "../ui/SortTriangles";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { BookmarkButton } from "./BookmarkButton";
import styles from "./TokenList.module.css";
import { TokenMetricCell } from "./TokenMetricCell";
import {
  LIST_SORT_LABELS,
  type ListColumnSort,
  type ListSortKey,
  nextListSort,
  sortTokensByColumn,
} from "./token-list-sort";

export { type ListColumnSort, type ListSortKey, nextListSort, sortTokensByColumn };
export const LIST_DOT_GRID = { cols: 30, rows: 9, scale: 0.55 } as const;

function SortHead({
  col,
  className,
  sort,
  onSort,
}: {
  readonly col: ListSortKey;
  readonly className?: string;
  readonly sort: ListColumnSort | null;
  readonly onSort: ((key: ListSortKey) => void) | undefined;
}) {
  const label = LIST_SORT_LABELS[col];
  if (onSort === undefined) {
    return <span className={cx(styles["end"], className)}>{label}</span>;
  }
  const active = sort?.key === col;
  const dirLabel = active ? (sort?.dir === "asc" ? ", smallest first" : ", biggest first") : "";
  return (
    <span className={cx(styles["end"], className)}>
      <button
        type="button"
        className={cx(styles["sortBtn"], active && styles["sortBtnActive"])}
        aria-pressed={active}
        aria-label={`Sort by ${label}${dirLabel}`}
        onClick={() => onSort(col)}
      >
        <span>{label}</span>
        <SortTriangles dir={active ? (sort?.dir ?? null) : null} />
      </button>
    </span>
  );
}

export interface TokenListProps {
  readonly tokens: readonly EnrichedToken[];
  readonly sort?: ListColumnSort | null;
  readonly onSort?: (key: ListSortKey) => void;
  readonly onResetSort?: () => void;
  readonly activeProviders?: readonly ProviderId[] | null;
  readonly onInspectSafety?: (token: LaunchpadToken) => void;
}

/** 12-column sortable market list with interactive column hover popovers and token-specific providers. */
export function TokenList({
  tokens,
  sort = null,
  onSort,
  onResetSort,
  activeProviders = null,
  onInspectSafety,
}: TokenListProps) {
  const hasLaunchpad = tokens.some((t) => t.launchpad != null);
  return (
    <div className={styles["list"]}>
      <div className={cx(styles["row"], styles["head"])}>
        <span aria-hidden="true" />
        <span className={styles["hideSm"]}>
          {onResetSort !== undefined ? (
            <button
              type="button"
              className={cx(
                styles["sortBtn"],
                styles["rankSortBtn"],
                sort === null && styles["sortBtnActive"],
              )}
              aria-label="Reset sort to default order"
              title="Reset to default order"
              onClick={onResetSort}
            >
              <span>#</span>
              <SortTriangles dir={sort === null ? "asc" : null} />
            </button>
          ) : (
            "#"
          )}
        </span>
        <span>Token</span>
        <SortHead col="price" sort={sort} onSort={onSort} />
        <SortHead col="change24h" sort={sort} onSort={onSort} />
        {(["marketCap", "volume24h", "buyShare", "liquidity"] as const).map((col) => (
          <SortHead
            key={col}
            col={col}
            className={styles["hideMd"] ?? ""}
            sort={sort}
            onSort={onSort}
          />
        ))}
        <SortHead
          col="holders"
          className={cx(styles["hideMd"], styles["hideLg"])}
          sort={sort}
          onSort={onSort}
        />
        <span className={cx(styles["end"], styles["hideSm"])}>
          {hasLaunchpad ? "Safety" : "Chart"}
        </span>
        <span className={cx(styles["end"], styles["hideMd"], styles["hideLg"])}>Providers</span>
      </div>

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

          return (
            <li key={token.mint} className={styles["item"]}>
              <div className={cx(styles["row"], styles["launchpadRow"])}>
                <span aria-hidden="true" />
                <span className={cx(styles["muted"], styles["num"], styles["hideSm"])}>
                  {idx + 1}
                </span>
                <span className={styles["token"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={32}
                  />
                  <span className={styles["names"]}>
                    <span className={styles["symRow"]}>
                      <Link href={href} className={styles["rowOverlayLink"]} prefetch={false}>
                        <span className={styles["sym"]}>{token.symbol}</span>
                      </Link>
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
                    <span className={styles["name"]}>{subtitle}</span>
                  </span>
                </span>
                <span className={cx(styles["end"], styles["num"], styles["price"])}>
                  <TokenMetricCell metric="price" token={token} href={href}>
                    {priceText}
                  </TokenMetricCell>
                </span>
                <span className={cx(styles["end"], styles["num"])}>
                  <TokenMetricCell metric="change" token={token} href={href}>
                    <ChangeBadge
                      value={token.change24hPct}
                      variant="arrow"
                      className={styles["change"] ?? ""}
                    />
                  </TokenMetricCell>
                </span>
                <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                  <TokenMetricCell metric="mcap" token={token} href={href}>
                    {formatCompact(token.marketCapUsd)}
                  </TokenMetricCell>
                </span>
                <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                  <TokenMetricCell metric="volume" token={token} href={href}>
                    {formatCompact(token.volume24hUsd)}
                  </TokenMetricCell>
                </span>
                <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                  <TokenMetricCell metric="buyFlow" token={token} href={href}>
                    <BuyFlowBar pct={token.buySharePct} />
                  </TokenMetricCell>
                </span>
                <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                  <TokenMetricCell metric="liquidity" token={token} href={href}>
                    {formatCompact(token.liquidityUsd)}
                  </TokenMetricCell>
                </span>
                <span
                  className={cx(styles["end"], styles["num"], styles["hideMd"], styles["hideLg"])}
                >
                  <TokenMetricCell metric="holders" token={token} href={href}>
                    {formatCompactCount(token.holders)}
                  </TokenMetricCell>
                </span>
                <span className={cx(styles["end"], styles["hideSm"], styles["sparkCell"])}>
                  {launchpad !== null && counts !== null ? (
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
                  ) : (
                    <DotSpark
                      values={token.sparkline24h ?? token.sparkline7d}
                      change={token.change24hPct}
                      size="mini"
                      grid={LIST_DOT_GRID}
                      className={styles["spark"] ?? ""}
                      label={`24-hour trend for ${token.name}`}
                    />
                  )}
                </span>
                <span className={cx(styles["end"], styles["hideMd"], styles["hideLg"])}>
                  <TokenMetricCell
                    metric="providers"
                    token={token}
                    href={href}
                    activeProviders={activeProviders}
                  >
                    <ProviderLogoStack providers={eligible.ordered} />
                  </TokenMetricCell>
                </span>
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
