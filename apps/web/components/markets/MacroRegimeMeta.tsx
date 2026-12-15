import { DASH } from "@upb/core/format";
import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { ChangeBadge } from "../visuals/Change";
import {
  type DefiMarketWire,
  formatDominancePct,
  type TrendingCategoryWire,
} from "./intelligence-types";
import styles from "./MacroRegime.module.css";
import {
  formatFundingHourlyBps,
  fundingRegimeLabel,
  type SectorRotationWire,
} from "./macro-regime-types";

const SUBMARKET_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface MacroRegimeMetaProps {
  readonly defi: DefiMarketWire | null;
  readonly trendingCats: readonly TrendingCategoryWire[];
  readonly sectorFunding: readonly SectorRotationWire[];
}

/** Structured 3-column terminal footer beneath the Macro cycle chart: DeFi pulse, Trending sectors, and Perps funding. */
export function MacroRegimeMeta({ defi, trendingCats, sectorFunding }: MacroRegimeMetaProps) {
  if (defi === null && trendingCats.length === 0 && sectorFunding.length === 0) return null;

  return (
    <div className={styles["metaGrid"]}>
      {defi !== null ? (
        <div className={styles["metaCol"]}>
          <h3 className={styles["metaColTitle"]}>DeFi pulse</h3>
          <dl className={styles["metaList"]} aria-label="DeFi pulse">
            <div className={styles["metaRow"]}>
              <dt className={styles["metaKey"]}>Market cap</dt>
              <dd className={styles["metaVal"]}>{formatCompact(defi.defiMarketCapUsd)}</dd>
            </div>
            <div className={styles["metaRow"]}>
              <dt className={styles["metaKey"]}>24h volume</dt>
              <dd className={styles["metaVal"]}>{formatCompact(defi.tradingVolume24hUsd)}</dd>
            </div>
            <div className={styles["metaRow"]}>
              <dt className={styles["metaKey"]}>DeFi share</dt>
              <dd className={styles["metaVal"]}>{formatDominancePct(defi.defiDominancePct)}</dd>
            </div>
            <div className={styles["metaRow"]}>
              <dt className={styles["metaKey"]}>Top protocol</dt>
              <dd className={styles["metaVal"]}>{defi.topCoinName ?? DASH}</dd>
            </div>
          </dl>
        </div>
      ) : null}

      {trendingCats.length > 0 ? (
        <div className={styles["metaCol"]}>
          <h3 className={styles["metaColTitle"]}>Trending sectors</h3>
          <ul className={styles["metaList"]} aria-label="Trending crypto categories">
            {trendingCats.slice(0, 4).map((cat) => {
              const href = SUBMARKET_SLUG_RE.test(cat.id)
                ? `/explore?tab=markets&scope=global&submarket=${encodeURIComponent(cat.id)}`
                : "/explore?tab=bundles";
              return (
                <li key={cat.id}>
                  <Link href={href} className={styles["metaLinkRow"]}>
                    <span className={styles["metaRowName"]}>{cat.name}</span>
                    <ChangeBadge value={cat.change24hPct} variant="arrow" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {sectorFunding.length > 0 ? (
        <div className={styles["metaCol"]}>
          <h3 className={styles["metaColTitle"]}>Perps funding</h3>
          <dl className={styles["metaList"]} aria-label="Perps funding regimes">
            {sectorFunding.slice(0, 4).map((s) => (
              <div key={s.categoryId} className={styles["metaRow"]}>
                <dt className={styles["metaRowName"]}>{s.label}</dt>
                <dd className={styles["metaFundingVal"]}>
                  <span className={styles["metaVal"]}>
                    {formatFundingHourlyBps(s.avgFundingHourlyBps)}
                  </span>
                  <span className={styles["metaRegime"]}>
                    {fundingRegimeLabel(s.fundingRegime)}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
}
