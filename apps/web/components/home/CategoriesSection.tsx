import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./CategoriesSection.module.css";
import { buildCategoryRows } from "./extras/category-panels";

export interface CategoriesSectionProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Full-width horizontal strip of 8 rounded-rectangle category cards with labels underneath. */
export function CategoriesSection({ tokens }: CategoriesSectionProps) {
  const rows = buildCategoryRows(tokens);

  return (
    <section className={styles["section"]} aria-labelledby="categories-heading">
      <div className={styles["head"]}>
        <h2 id="categories-heading" className={styles["heading"]}>
          Categories.
        </h2>
        <Link href="/markets#universe" className={styles["actionBtn"]} prefetch={false}>
          View all →
        </Link>
      </div>

      <div className={styles["strip"]}>
        {rows.map((row) => (
          <Link key={row.id} href={row.href} className={styles["item"]} prefetch={false}>
            <span className={styles["card"]}>
              <span className={styles["logoStack"]} aria-hidden="true">
                {row.leaders.slice(0, 3).map((leader) => (
                  <span key={leader.mint} className={styles["logoItem"]}>
                    <TokenLogo
                      url={leader.logoUrl}
                      mint={leader.mint}
                      symbol={leader.symbol}
                      size={32}
                    />
                  </span>
                ))}
              </span>

              <span className={styles["volBlock"]}>
                <span className={styles["volVal"]}>{formatCompact(row.volume24h)}</span>
                <ChangeBadge
                  value={row.volumeChange24h}
                  variant="arrow"
                  className={styles["volChange"] ?? ""}
                />
              </span>
            </span>

            <span className={styles["label"]}>{row.label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
