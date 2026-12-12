import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { buildCategoryRows } from "./extras/category-panels";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { MarketNewsPanel } from "./MarketNewsPanel";
import styles from "./MarketOverviewSection.module.css";

export interface MarketOverviewSectionProps {
  readonly tokens: readonly EnrichedToken[];
  readonly intelligence?: HeroIntelligenceData | null;
}

/** Combined 3-column homepage band: full-bleed 4x2 Categories (2 cols) + narrower News (1 col). */
export function MarketOverviewSection({ tokens, intelligence = null }: MarketOverviewSectionProps) {
  const rows = buildCategoryRows(tokens);

  return (
    <section className={styles["section"]} aria-label="Market overview">
      <div className={styles["grid"]}>
        <div className={styles["col"]}>
          <div className={styles["colHead"]}>
            <h2 id="categories-heading" className={styles["sectionTitle"]}>
              Categories.
            </h2>
          </div>

          <div className={styles["panel"]}>
            <div className={styles["catGrid"]}>
              {rows.map((row) => (
                <Link key={row.id} href={row.href} className={styles["catItem"]} prefetch={false}>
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

                  <span className={styles["catLabel"]}>{row.label}</span>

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
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className={styles["newsCol"]}>
          <MarketNewsPanel tokens={tokens} intelligence={intelligence} />
        </div>
      </div>
    </section>
  );
}
