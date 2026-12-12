import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./CategoriesSection.module.css";
import { buildCategoryRows } from "./extras/category-panels";

export interface CategoriesSectionProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Full-width horizontal strip of 8 compact tactile rounded category cards. */
export function CategoriesSection({ tokens }: CategoriesSectionProps) {
  const rows = buildCategoryRows(tokens);

  return (
    <section className={styles["section"]} aria-labelledby="categories-heading">
      <div className={styles["head"]}>
        <h2 id="categories-heading" className={styles["heading"]}>
          Categories
        </h2>
        <Link href="/markets#universe" className={styles["actionBtn"]} prefetch={false}>
          View all →
        </Link>
      </div>

      <div className={styles["strip"]}>
        {rows.map((row) => (
          <Link key={row.id} href={row.href} className={styles["card"]} prefetch={false}>
            <span className={styles["logoStack"]} aria-hidden="true">
              {row.leaders.slice(0, 3).map((leader) => (
                <span key={leader.mint} className={styles["logoItem"]}>
                  <TokenLogo
                    url={leader.logoUrl}
                    mint={leader.mint}
                    symbol={leader.symbol}
                    size={24}
                  />
                </span>
              ))}
            </span>

            <span className={styles["mid"]}>
              <span className={styles["label"]}>{row.label}</span>
              <ChangeBadge
                value={row.change24h}
                variant="arrow"
                className={styles["change"] ?? ""}
              />
            </span>

            <span className={styles["metrics"]}>
              <span className={styles["metricRow"]}>
                <span className={styles["metricKey"]}>MCap</span>
                <span className={styles["metricVal"]}>{formatCompact(row.marketCap)}</span>
              </span>
              <span className={styles["metricRow"]}>
                <span className={styles["metricKey"]}>Vol</span>
                <span className={styles["metricVal"]}>{formatCompact(row.volume24h)}</span>
              </span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
