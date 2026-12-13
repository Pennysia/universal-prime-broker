import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { buildBundles } from "./extras/BundleCards";
import { buildCategoryRows } from "./extras/category-panels";
import styles from "./MarketOverviewSection.module.css";

const MAX_BUNDLES = 6;

export interface MarketOverviewSectionProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Aligned 72/28 homepage band: 2x4 Categories card grid (left) + borderless 6-bundle list (right). */
export function MarketOverviewSection({ tokens }: MarketOverviewSectionProps) {
  const rows = buildCategoryRows(tokens);
  const bundles = buildBundles(tokens).slice(0, MAX_BUNDLES);

  return (
    <section className={styles["section"]} aria-label="Market overview">
      <div className={styles["grid"]}>
        <div className={styles["col"]}>
          <div className={styles["colHead"]}>
            <h2 id="categories-heading" className={styles["sectionTitle"]}>
              Categories
            </h2>
          </div>

          <ul className={styles["catGrid"]} aria-label="Token categories">
            {rows.map((row) => (
              <li key={row.id} className={styles["catGridItem"]}>
                <Link href={row.href} className={styles["catCard"]} prefetch={false}>
                  <span className={styles["catLeft"]}>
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

                    <span className={styles["catInfo"]}>
                      <span className={styles["catTitleRow"]}>
                        <span className={styles["catCardName"]}>{row.label}</span>
                        <span className={styles["catCount"]}>
                          {row.members.length} {row.members.length === 1 ? "token" : "tokens"}
                        </span>
                      </span>
                      <span className={styles["volVal"]}>
                        {row.volume24h !== null ? `${formatCompact(row.volume24h)} vol` : "—"}
                      </span>
                    </span>
                  </span>

                  <DotSpark
                    values={row.spark24h}
                    change={row.change24h}
                    size="mini"
                    className={styles["catSpark"] ?? ""}
                    label={`${row.label} 24-hour category trend`}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className={styles["col"]}>
          <div className={styles["colHead"]}>
            <h2 id="bundles-heading" className={styles["sectionTitle"]}>
              Bundles
            </h2>
          </div>

          <div className={styles["bundleCard"]}>
            <ul className={styles["bundleList"]} aria-label="Curated Bundles">
              {bundles.map((bundle) => (
                <li key={bundle.id} className={styles["bundleItem"]}>
                  <Link href={bundle.href} className={styles["bundleRow"]} prefetch={false}>
                    <span className={styles["bundleLeft"]}>
                      <span className={styles["bundleLogos"]} aria-hidden="true">
                        {bundle.members.slice(0, 3).map((member) => (
                          <span key={member.mint} className={styles["logoItem"]}>
                            <TokenLogo
                              url={member.logoUrl}
                              mint={member.mint}
                              symbol={member.symbol}
                              size={32}
                            />
                          </span>
                        ))}
                      </span>

                      <span className={styles["bundleInfo"]}>
                        <span className={styles["bundleTitle"]}>{bundle.title}</span>
                        <span className={styles["bundleMeta"]}>{bundle.members.length} tokens</span>
                      </span>
                    </span>

                    <span className={styles["bundleRight"]}>
                      <span className={styles["bundlePerf"]}>
                        <ChangeBadge
                          value={bundle.change24hPct}
                          variant="arrow"
                          className={styles["bundlePct"] ?? ""}
                        />
                        <span className={styles["bundleSub"]}>24h price</span>
                      </span>
                      <span className={styles["bundleChev"]} aria-hidden="true">
                        ›
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
