import type { ProviderId } from "@upb/core/model/offer";
import Link from "next/link";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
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

export type ListSortKey =
  | "change24h"
  | "marketCap"
  | "volume24h"
  | "buyShare"
  | "liquidity"
  | "holders";

export interface ListColumnSort {
  readonly key: ListSortKey;
  readonly dir: "desc" | "asc";
}

export const LIST_DOT_GRID = { cols: 30, rows: 9, scale: 0.55 } as const;

const SORT_LABELS: Readonly<Record<ListSortKey, string>> = {
  change24h: "24h%",
  marketCap: "Market cap",
  volume24h: "Volume 24h",
  buyShare: "Buy Flow",
  liquidity: "Liquidity",
  holders: "Holders",
};

/** Cycles a table column sort: desc -> asc -> cleared. */
export function nextListSort(cur: ListColumnSort | null, key: ListSortKey): ListColumnSort | null {
  if (cur === null || cur.key !== key) return { key, dir: "desc" };
  return cur.dir === "desc" ? { key, dir: "asc" } : null;
}

function numericField(token: EnrichedToken, key: ListSortKey): number | null {
  if (key === "change24h") return token.change24hPct;
  if (key === "marketCap") return token.marketCapUsd;
  if (key === "volume24h") return token.volume24hUsd;
  if (key === "buyShare") return token.buySharePct;
  if (key === "liquidity") return token.liquidityUsd;
  return token.holders;
}

/** Sorts tokens by a numeric list column, always keeping missing (null) figures last. */
export function sortTokensByColumn(
  tokens: readonly EnrichedToken[],
  sort: ListColumnSort,
): EnrichedToken[] {
  return [...tokens].sort((a, b) => {
    const av = numericField(a, sort.key);
    const bv = numericField(b, sort.key);
    if (av === null && bv === null) return a.symbol.localeCompare(b.symbol);
    if (av === null) return 1;
    if (bv === null) return -1;
    const diff = sort.dir === "asc" ? av - bv : bv - av;
    return diff !== 0 ? diff : a.symbol.localeCompare(b.symbol);
  });
}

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
  const label = SORT_LABELS[col];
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

/** 12-column sortable market list view with leading bookmark, Buy Flow bar, liquidity, holders, DotSpark/screening, and live provider logos. */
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
        <span className={styles["end"]}>Price</span>
        <SortHead col="change24h" sort={sort} onSort={onSort} />
        <SortHead col="marketCap" className={styles["hideMd"] ?? ""} sort={sort} onSort={onSort} />
        <SortHead col="volume24h" className={styles["hideMd"] ?? ""} sort={sort} onSort={onSort} />
        <SortHead col="buyShare" className={styles["hideMd"] ?? ""} sort={sort} onSort={onSort} />
        <SortHead col="liquidity" className={styles["hideMd"] ?? ""} sort={sort} onSort={onSort} />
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
          const cells = (
            <>
              <span aria-hidden="true" />
              <span className={cx(styles["muted"], styles["num"], styles["hideSm"])}>
                {idx + 1}
              </span>
              <span className={styles["token"]}>
                <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={32} />
                <span className={styles["names"]}>
                  <span className={styles["symRow"]}>
                    {launchpad !== null ? (
                      <Link href={href} className={styles["rowOverlayLink"]} prefetch={false}>
                        <span className={styles["sym"]}>{token.symbol}</span>
                      </Link>
                    ) : (
                      <span className={styles["sym"]}>{token.symbol}</span>
                    )}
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
              <span className={cx(styles["end"], styles["num"], styles["price"])}>{priceText}</span>
              <span className={cx(styles["end"], styles["num"])}>
                <ChangeBadge
                  value={token.change24hPct}
                  variant="arrow"
                  className={styles["change"] ?? ""}
                />
              </span>
              <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                {formatCompact(token.marketCapUsd)}
              </span>
              <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                {formatCompact(token.volume24hUsd)}
              </span>
              <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                <BuyFlowBar pct={token.buySharePct} />
              </span>
              <span className={cx(styles["end"], styles["num"], styles["hideMd"])}>
                {formatCompact(token.liquidityUsd)}
              </span>
              <span
                className={cx(styles["end"], styles["num"], styles["hideMd"], styles["hideLg"])}
              >
                {formatCompactCount(token.holders)}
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
                <ProviderLogoStack providers={activeProviders} />
              </span>
            </>
          );

          return (
            <li key={token.mint} className={styles["item"]}>
              {launchpad !== null ? (
                <div className={cx(styles["row"], styles["launchpadRow"])}>{cells}</div>
              ) : (
                <Link href={href} className={styles["row"]} prefetch={false}>
                  {cells}
                </Link>
              )}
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
