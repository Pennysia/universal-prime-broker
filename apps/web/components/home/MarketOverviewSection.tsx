import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { BundleCards } from "./extras/BundleCards";
import { buildCategoryRows } from "./extras/category-panels";
import styles from "./MarketOverviewSection.module.css";

export interface MarketOverviewSectionProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Combined 72/28 homepage band: 3x2 Curated Bundles grid (left) + 2x4 Categories grid (right). */
export function MarketOverviewSection({ tokens }: MarketOverviewSectionProps) {
  const rows = buildCategoryRows(tokens);

  return (
    <section className={styles["section"]} aria-label="Market overview">
      <div className={styles["grid"]}>
        <div className={styles["bundlesCol"]}>
          <BundleCards tokens={tokens} layout="grid" />
        </div>

        <div className={styles["col"]}>
          <div className={styles["colHead"]}>
            <h2 id="categories-heading" className={styles["sectionTitle"]}>
              Categories.
            </h2>
          </div>

          <div className={styles["catGrid"]}>
            {rows.map((row) => (
              <Link key={row.id} href={row.href} className={styles["catItem"]} prefetch={false}>
                <span className={styles["catCard"]}>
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
                    <span className={styles["volVal"]}>
                      {row.volume24h !== null ? `${formatCompact(row.volume24h)} vol` : "—"}
                    </span>
                    <ChangeBadge
                      value={row.volumeChange24h}
                      variant="arrow"
                      className={styles["volChange"] ?? ""}
                    />
                  </span>
                </span>

                <span className={styles["catLabel"]}>{row.label}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
