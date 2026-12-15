"use client";

import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthMoverRow,
  type MarketHealthScope,
  pctTone,
  scopeLabel,
} from "./health-types";
import styles from "./MarketHealthTerminal.module.css";

function MoverMark({ row }: { readonly row: HealthMoverRow }) {
  if (row.logoUrl !== null) {
    return (
      // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
      <img src={row.logoUrl} alt="" width={20} height={20} className={styles["coinLogoSm"]} />
    );
  }
  return (
    <span className={styles["coinFallbackSm"]} aria-hidden="true">
      {row.symbol.slice(0, 2)}
    </span>
  );
}

function MoverCard({
  id,
  title,
  scopeTag,
  columnLabel,
  mode,
  rows,
  loading,
  onSeeAll,
}: {
  readonly id: string;
  readonly title: string;
  readonly scopeTag: string;
  readonly columnLabel: string;
  readonly mode: "change" | "volume";
  readonly rows: readonly HealthMoverRow[];
  readonly loading: boolean;
  readonly onSeeAll?: (() => void) | undefined;
}) {
  const visible = rows.slice(0, 5);
  return (
    <section className={styles["card"]} aria-labelledby={id}>
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 id={id} className={styles["cardTitle"]}>
            {title}
          </h2>
          <span className={styles["cardHint"]}>{scopeTag}</span>
        </div>
        {onSeeAll !== undefined ? (
          <button type="button" className={styles["seeAllBtn"]} onClick={onSeeAll}>
            See all →
          </button>
        ) : (
          <a href="#universe" className={styles["seeAllLink"]}>
            See all →
          </a>
        )}
      </div>

      {visible.length === 0 ? (
        <p className={styles["emptyInline"]}>
          {loading ? "Loading…" : `No ${title.toLowerCase()} returned right now.`}
        </p>
      ) : (
        <table className={styles["miniTable"]}>
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col" className={styles["num"]}>
                {columnLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const tone = pctTone(row.change24hPct);
              const toneCls =
                tone === "up"
                  ? styles["toneUp"]
                  : tone === "down"
                    ? styles["toneDown"]
                    : styles["toneFlat"];
              const assetInner = (
                <>
                  <MoverMark row={row} />
                  <span className={styles["moverSym"]}>{row.symbol}</span>
                  <span className={styles["moverName"]}>{row.name}</span>
                </>
              );
              return (
                <tr key={row.id}>
                  <td>
                    {row.tradeHref !== null ? (
                      <Link href={row.tradeHref} className={styles["moverAssetLink"]}>
                        {assetInner}
                      </Link>
                    ) : (
                      <span className={styles["moverAssetStatic"]}>{assetInner}</span>
                    )}
                  </td>
                  <td
                    className={cx(
                      styles["num"],
                      mode === "change" ? toneCls : styles["moverVolVal"],
                    )}
                  >
                    {mode === "change"
                      ? formatSignedPct(row.change24hPct)
                      : formatCompact(row.volume24hUsd)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export interface MarketHealthMoversProps {
  readonly scope?: MarketHealthScope;
  readonly submarketName?: string | null;
  readonly gainers: readonly HealthMoverRow[];
  readonly losers: readonly HealthMoverRow[];
  readonly mostActive: readonly HealthMoverRow[];
  readonly loading: boolean;
  readonly onSeeAllUniverse?: (() => void) | undefined;
}

/** Bottom 3-up equal cards: Gainers, Losers, and Most active (non-stablecoins in active scope). */
export function MarketHealthMovers({
  scope = "solana",
  submarketName = null,
  gainers,
  losers,
  mostActive,
  loading,
  onSeeAllUniverse,
}: MarketHealthMoversProps) {
  const scopeTag = submarketName ?? scopeLabel(scope);
  return (
    <div className={styles["bottomGrid"]}>
      <MoverCard
        id="mh-gainers-h"
        title="Gainers"
        scopeTag={scopeTag}
        columnLabel="Change"
        mode="change"
        rows={gainers}
        loading={loading}
        onSeeAll={onSeeAllUniverse}
      />
      <MoverCard
        id="mh-losers-h"
        title="Losers"
        scopeTag={scopeTag}
        columnLabel="Change"
        mode="change"
        rows={losers}
        loading={loading}
        onSeeAll={onSeeAllUniverse}
      />
      <MoverCard
        id="mh-active-h"
        title="Most active"
        scopeTag={scopeTag}
        columnLabel="Traded"
        mode="volume"
        rows={mostActive}
        loading={loading}
        onSeeAll={onSeeAllUniverse}
      />
    </div>
  );
}
