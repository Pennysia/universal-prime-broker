import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./CategoryCards.module.css";
import { CardRail } from "./extras/CardRail";
import {
  BIG_LAYOUTS,
  type BigLayout,
  buildCategoryRows,
  type CategoryPanelRow,
  type CategoryStandouts,
  planColumns,
  type TypeColumn,
} from "./extras/category-panels";

export { BIG_LAYOUTS, type BigLayout, planColumns, type TypeColumn };

export interface CategoryCardsProps {
  readonly tokens: readonly EnrichedToken[];
}

function NameRow({
  row,
  titleClass,
}: {
  readonly row: CategoryPanelRow;
  readonly titleClass: string;
}) {
  return (
    <span className={styles["nameRow"]}>
      <span className={titleClass}>{row.label}</span>
      <span className={styles["stack"]} aria-hidden="true">
        {row.leaders.map((t) => (
          <span key={t.mint} className={styles["logoSlot"]}>
            <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={22} />
          </span>
        ))}
      </span>
    </span>
  );
}

function Foot({ standouts }: { readonly standouts: CategoryStandouts }) {
  if (!standouts) return <span className={styles["movers"]} />;
  if (standouts.kind === "peg") {
    return (
      <span className={styles["movers"]}>
        <span className={styles["mover"]}>
          <span className={styles["moverLabelWide"]}>Furthest from $1</span>
          <span className={styles["moverSym"]}>{standouts.furthest.symbol}</span>
          <span className={styles["moverVal"]}>
            <ChangeBadge value={standouts.furthest.change} variant="arrow" />
          </span>
        </span>
      </span>
    );
  }
  return (
    <span className={styles["movers"]}>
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
    </span>
  );
}

function TypeCard({ row, layout }: { readonly row: CategoryPanelRow; readonly layout: BigLayout }) {
  return (
    <Link
      href={row.href}
      prefetch={false}
      className={cx(styles["acard"], styles[`layout_${layout}`], styles[`pal_${row.id}`])}
    >
      <NameRow row={row} titleClass={styles["acardTitle"] ?? ""} />
      <span className={styles["perf"]}>
        <span className={styles["bigChange"]}>
          <ChangeBadge value={row.change24h} variant="arrow" />
        </span>
        <span className={styles["perfSub"]}>24h</span>
      </span>
      <span className={styles["stats"]}>
        <span className={styles["stat"]}>
          <span className={styles["statLabel"]}>Market cap</span>
          <span className={styles["statValue"]}>{formatCompact(row.marketCap)}</span>
        </span>
        <span className={styles["stat"]}>
          <span className={styles["statLabel"]}>Volume 24h</span>
          <span className={styles["statValue"]}>{formatCompact(row.volume24h)}</span>
        </span>
        <span className={styles["stat"]}>
          <span className={styles["statLabel"]}>Tokens</span>
          <span className={styles["statValue"]}>{row.members.length}</span>
        </span>
        <span className={styles["stat"]}>
          <span className={styles["statLabel"]}>Up / down</span>
          <span className={styles["statValue"]}>
            {row.up + row.down > 0 ? (
              <>
                <span className={styles["upText"]}>{row.up}</span> /{" "}
                <span className={styles["downText"]}>{row.down}</span>
              </>
            ) : (
              "—"
            )}
          </span>
        </span>
      </span>
      <DotSpark
        values={row.spark24h}
        change={row.change24h}
        size="mini"
        className={styles["acardSpark"] ?? ""}
        label={`${row.label} 24-hour index`}
      />
      <Foot standouts={row.standouts} />
    </Link>
  );
}

function TypeTile({
  row,
  tone,
}: {
  readonly row: CategoryPanelRow;
  readonly tone: "deep" | "soft";
}) {
  return (
    <Link
      href={row.href}
      prefetch={false}
      className={cx(styles["atile"], styles[`tile_${tone}`], styles[`pal_${row.id}`])}
    >
      <NameRow row={row} titleClass={styles["atileTitle"] ?? ""} />
      <span className={styles["tileLines"]}>
        <span className={styles["tileLine"]}>
          <ChangeBadge value={row.change24h} variant="arrow" /> 24h
        </span>
        <span className={styles["tileLine"]}>
          {formatCompact(row.marketCap)} cap · {formatCompact(row.volume24h)} vol
        </span>
      </span>
      <DotSpark
        values={row.spark24h}
        change={row.change24h}
        size="mini"
        className={styles["atileSpark"] ?? ""}
        label={`${row.label} 24-hour index`}
      />
    </Link>
  );
}

/** "Shop by category." horizontal rail alternating full-height market cards and half-height tile pairs. */
export function CategoryCards({ tokens }: CategoryCardsProps) {
  const rows = buildCategoryRows(tokens);
  if (rows.length === 0) return null;
  let bigIndex = 0;

  return (
    <CardRail
      id="rail-types"
      title="Shop by category."
      lead="Every kind of token, one tap away."
      noun="types"
    >
      {planColumns(rows).map((col) =>
        "big" in col ? (
          <li key={col.big.id} className={styles["typeCol"]}>
            <TypeCard
              row={col.big}
              layout={BIG_LAYOUTS[bigIndex++ % BIG_LAYOUTS.length] ?? "band"}
            />
          </li>
        ) : (
          <li key={col.pair[0].id} className={cx(styles["typeCol"], styles["typeColPair"])}>
            <TypeTile row={col.pair[0]} tone="deep" />
            <TypeTile row={col.pair[1]} tone="soft" />
          </li>
        ),
      )}
    </CardRail>
  );
}
