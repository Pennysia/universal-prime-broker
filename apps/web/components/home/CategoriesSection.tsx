import Link from "next/link";
import { type EnrichedToken, formatCompact, formatPct } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./CategoriesSection.module.css";
import { buildCategoryRows, type CategoryPanelRow } from "./extras/category-panels";

function HealthBar({
  up,
  down,
  id,
  label,
}: {
  readonly up: number;
  readonly down: number;
  readonly id: string;
  readonly label: string;
}) {
  const total = up + down;
  const upW = total > 0 ? Math.max(0, Math.min(100, (up / total) * 100)) : 0;
  const downW = total > 0 ? Math.max(0, 100 - upW) : 0;
  const clipId = `catsec-${id}`;
  return (
    <svg
      className={styles["healthSvg"]}
      viewBox="0 0 100 5"
      preserveAspectRatio="none"
      role="img"
      aria-label={total > 0 ? `${label}: ${up} up, ${down} down` : `${label} health unavailable`}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width={100} height={5} rx={2.5} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x={0} y={0} width={100} height={5} className={styles["svgTrack"]} />
        {upW > 0 ? <rect x={0} y={0} width={upW} height={5} className={styles["svgUp"]} /> : null}
        {downW > 0 ? (
          <rect x={upW} y={0} width={downW} height={5} className={styles["svgDown"]} />
        ) : null}
      </g>
    </svg>
  );
}

function StandoutCell({ row }: { readonly row: CategoryPanelRow }) {
  const s = row.standouts;
  if (s === null) return <span className={styles["standoutEmpty"]}>—</span>;
  if (s.kind === "peg") {
    const off = s.furthest;
    return (
      <span className={styles["standout"]}>
        <span className={styles["standoutSym"]}>{off.symbol}</span>
        <span className={styles["standoutPeg"]}>{formatPct(off.change)} vs $1</span>
      </span>
    );
  }
  const best = s.best;
  return (
    <span className={styles["standout"]}>
      <span className={styles["standoutSym"]}>{best.symbol}</span>
      <span
        className={cx(
          styles["standoutPct"],
          best.change >= 0 ? styles["toneUp"] : styles["toneDown"],
        )}
      >
        {formatPct(best.change)}
      </span>
    </span>
  );
}

export interface CategoriesSectionProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Dedicated full-width Categories table linking each of the 8 reviewed categories to its page. */
export function CategoriesSection({ tokens }: CategoriesSectionProps) {
  const rows = buildCategoryRows(tokens);

  return (
    <section className={styles["section"]} aria-labelledby="categories-heading">
      <div className={styles["card"]}>
        <div className={styles["head"]}>
          <h2 id="categories-heading" className={styles["title"]}>
            Categories
          </h2>
          <Link href="/markets#universe" className={styles["actionBtn"]} prefetch={false}>
            View all →
          </Link>
        </div>

        <div className={styles["colHead"]} aria-hidden="true">
          <span>Category</span>
          <span className={styles["healthCol"]}>Health</span>
          <span className={styles["numHead"]}>Market cap</span>
          <span className={cx(styles["numHead"], styles["volCol"])}>Volume 24h</span>
          <span className={styles["numHead"]}>24h</span>
          <span className={cx(styles["numHead"], styles["standoutCol"])}>Standout</span>
          <span />
        </div>

        <div className={styles["list"]}>
          {rows.map((row) => {
            const activeCount = row.up + row.down;
            return (
              <Link key={row.id} href={row.href} className={styles["row"]} prefetch={false}>
                <span className={styles["catId"]}>
                  <span className={styles["logoStack"]} aria-hidden="true">
                    {row.leaders.slice(0, 3).map((leader) => (
                      <span key={leader.mint} className={styles["logoItem"]}>
                        <TokenLogo
                          url={leader.logoUrl}
                          mint={leader.mint}
                          symbol={leader.symbol}
                          size={20}
                        />
                      </span>
                    ))}
                  </span>
                  <span className={styles["catLabel"]}>{row.label}</span>
                  <span className={styles["catCount"]}>{row.members.length}</span>
                </span>

                <span className={cx(styles["healthCell"], styles["healthCol"])}>
                  <HealthBar up={row.up} down={row.down} id={row.id} label={row.label} />
                  <span className={styles["ratio"]}>
                    {activeCount > 0 ? `${row.up}/${row.down}` : "—"}
                  </span>
                </span>

                <span className={styles["numCell"]}>{formatCompact(row.marketCap)}</span>
                <span className={cx(styles["numCell"], styles["volCol"])}>
                  {formatCompact(row.volume24h)}
                </span>
                <span className={styles["changeCell"]}>
                  <ChangeBadge
                    value={row.change24h}
                    variant="arrow"
                    className={styles["change"] ?? ""}
                  />
                </span>
                <span className={cx(styles["standoutCell"], styles["standoutCol"])}>
                  <StandoutCell row={row} />
                </span>
                <span className={styles["chev"]} aria-hidden="true">
                  ›
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
