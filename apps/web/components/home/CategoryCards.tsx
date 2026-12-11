import Link from "next/link";
import {
  categoryIndex,
  type EnrichedToken,
  formatCompact,
  TOKEN_CATEGORIES,
} from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./CategoryCards.module.css";

export interface CategoryCardsProps {
  readonly tokens: readonly EnrichedToken[];
}

interface MoverSummary {
  readonly symbol: string;
  readonly change: number;
}

type CategoryStandouts =
  | { readonly kind: "movers"; readonly best: MoverSummary; readonly worst: MoverSummary }
  | { readonly kind: "peg"; readonly furthest: MoverSummary }
  | null;

const isFiniteNum = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

function sumFinite(values: readonly (number | null)[]): number | null {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (!isFiniteNum(v)) continue;
    sum += v;
    count += 1;
  }
  return count > 0 ? sum : null;
}

function categoryStandouts(
  members: readonly EnrichedToken[],
  isStable: boolean,
): CategoryStandouts {
  if (isStable) {
    let furthest: MoverSummary | null = null;
    for (const token of members) {
      if (!isFiniteNum(token.priceUsd)) continue;
      const offPct = (token.priceUsd - 1) * 100;
      if (!furthest || Math.abs(offPct) > Math.abs(furthest.change)) {
        furthest = { symbol: token.symbol, change: offPct };
      }
    }
    return furthest ? { kind: "peg", furthest } : null;
  }

  const priced = members.filter(
    (token): token is EnrichedToken & { readonly change24hPct: number } =>
      isFiniteNum(token.change24hPct),
  );
  if (priced.length < 2) return null;

  const sorted = [...priced].sort((a, b) => b.change24hPct - a.change24hPct);
  const best = sorted[0];
  const worst = sorted.at(-1);
  if (!best || !worst) return null;
  return {
    kind: "movers",
    best: { symbol: best.symbol, change: best.change24hPct },
    worst: { symbol: worst.symbol, change: worst.change24hPct },
  };
}

function breadthCounts(members: readonly EnrichedToken[]) {
  let up = 0;
  let down = 0;
  for (const token of members) {
    if (!isFiniteNum(token.change24hPct) || token.change24hPct === 0) continue;
    if (token.change24hPct > 0) up += 1;
    else down += 1;
  }
  return { up, down };
}

/** "Shop by category" 4-card market-panel grid linking to /category/[slug]. */
export function CategoryCards({ tokens }: CategoryCardsProps) {
  return (
    <section className={styles["section"]} aria-labelledby="categories-heading">
      <div className={styles["head"]}>
        <h2 id="categories-heading" className={styles["heading"]}>
          Shop by category.{" "}
          <span className={styles["lead"]}>Every kind of reviewed Solana token, one tap away.</span>
        </h2>
      </div>

      <ul className={styles["grid"]}>
        {TOKEN_CATEGORIES.map((cat) => {
          const idx = categoryIndex(tokens, cat.id);
          const count = idx.members.length;
          const totalCap = sumFinite(idx.members.map((m) => m.marketCapUsd));
          const totalVol = sumFinite(idx.members.map((m) => m.volume24hUsd));
          const { up, down } = breadthCounts(idx.members);
          const standouts = categoryStandouts(idx.members, cat.id === "stable");

          return (
            <li key={cat.id} className={styles["item"]}>
              <Link href={`/category/${cat.slug}`} className={styles["card"]} prefetch={false}>
                <span className={styles["top"]}>
                  <span className={styles["nameRow"]}>
                    <span className={styles["title"]}>{cat.label}</span>
                    <span className={styles["stack"]} aria-hidden="true">
                      {idx.members.slice(0, 3).map((member) => (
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
                  </span>
                  <span className={styles["countPill"]}>
                    {count} {count === 1 ? "token" : "tokens"}
                  </span>
                </span>

                <span className={styles["perf"]}>
                  <span className={styles["bigChange"]}>
                    <ChangeBadge value={idx.change24h} variant="arrow" />
                  </span>
                  <span className={styles["perfSub"]}>24h</span>
                </span>

                <span className={styles["stats"]}>
                  <span className={styles["stat"]}>
                    <span className={styles["statLabel"]}>Market cap</span>
                    <span className={styles["statValue"]}>{formatCompact(totalCap)}</span>
                  </span>
                  <span className={styles["stat"]}>
                    <span className={styles["statLabel"]}>Volume 24h</span>
                    <span className={styles["statValue"]}>{formatCompact(totalVol)}</span>
                  </span>
                  <span className={styles["stat"]}>
                    <span className={styles["statLabel"]}>Up / down</span>
                    <span className={styles["statValue"]}>
                      {up + down > 0 ? (
                        <>
                          <span className={styles["upText"]}>{up}</span> /{" "}
                          <span className={styles["downText"]}>{down}</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </span>
                  </span>
                  <span className={styles["stat"]}>
                    <span className={styles["statLabel"]}>Lead</span>
                    <span className={styles["statValue"]}>{idx.members[0]?.symbol ?? "—"}</span>
                  </span>
                </span>

                <span className={styles["sparkWrap"]}>
                  <DotSpark
                    values={idx.spark24h}
                    change={idx.change24h}
                    size="mini"
                    className={styles["spark"] ?? ""}
                    label={`${cat.label} 24-hour index`}
                  />
                </span>

                <span className={styles["foot"]}>
                  {standouts?.kind === "movers" ? (
                    <>
                      <span className={styles["mover"]}>
                        <span className={styles["moverLabel"]}>Best</span>
                        <span className={styles["moverSym"]}>{standouts.best.symbol}</span>
                        <span className={styles["moverVal"]}>
                          <ChangeBadge value={standouts.best.change} variant="arrow" />
                        </span>
                      </span>
                      <span className={styles["mover"]}>
                        <span className={styles["moverLabel"]}>Worst</span>
                        <span className={styles["moverSym"]}>{standouts.worst.symbol}</span>
                        <span className={styles["moverVal"]}>
                          <ChangeBadge value={standouts.worst.change} variant="arrow" />
                        </span>
                      </span>
                    </>
                  ) : standouts?.kind === "peg" ? (
                    <span className={styles["mover"]}>
                      <span className={styles["moverLabelWide"]}>Furthest from $1</span>
                      <span className={styles["moverSym"]}>{standouts.furthest.symbol}</span>
                      <span className={styles["moverVal"]}>
                        <ChangeBadge value={standouts.furthest.change} variant="arrow" />
                      </span>
                    </span>
                  ) : (
                    <span className={styles["about"]}>{cat.about}</span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
