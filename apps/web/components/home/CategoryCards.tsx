import Link from "next/link";
import { categoryIndex, type EnrichedToken, TOKEN_CATEGORIES } from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./CategoryCards.module.css";

export interface CategoryCardsProps {
  readonly tokens: readonly EnrichedToken[];
}

/** "Shop by category" 4-card overview grid linking to /category/[slug]. */
export function CategoryCards({ tokens }: CategoryCardsProps) {
  return (
    <section className={styles["section"]} aria-labelledby="categories-heading">
      <div className={styles["head"]}>
        <h2 id="categories-heading" className={styles["heading"]}>
          Shop by category
        </h2>
        <p className={styles["lead"]}>Every kind of reviewed Solana token, one tap away.</p>
      </div>

      <ul className={styles["grid"]}>
        {TOKEN_CATEGORIES.map((cat) => {
          const idx = categoryIndex(tokens, cat.id);
          const count = idx.members.length;
          return (
            <li key={cat.id}>
              <Link href={`/category/${cat.slug}`} className={styles["card"]} prefetch={false}>
                <div className={styles["top"]}>
                  <span className={styles["title"]}>{cat.label}</span>
                  <span className={styles["stack"]} aria-hidden="true">
                    {idx.members.slice(0, 4).map((member) => (
                      <span key={member.mint} className={styles["logoSlot"]}>
                        <TokenLogo
                          url={member.logoUrl}
                          mint={member.mint}
                          symbol={member.symbol}
                          size={22}
                        />
                      </span>
                    ))}
                  </span>
                </div>

                <div className={styles["meta"]}>
                  <span className={styles["count"]}>
                    {count} {count === 1 ? "token" : "tokens"}
                  </span>
                  <ChangeBadge value={idx.change24h} variant="arrow" period="24h" />
                </div>

                <p className={styles["about"]}>{cat.about}</p>

                <div className={styles["spark"]}>
                  <DotSpark
                    values={idx.spark24h}
                    change={idx.change24h}
                    size="mini"
                    label={`${cat.label} 24-hour index`}
                  />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
