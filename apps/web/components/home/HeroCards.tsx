import Link from "next/link";
import type { ReactNode } from "react";
import {
  type BiggestMovers,
  categoryIndex,
  type EnrichedToken,
  formatCompact,
  formatUsd,
  type MarketPulse,
  TOKEN_CATEGORIES,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotMeter } from "../visuals/DotMeter";
import { ResponsiveDotSpark } from "../visuals/ResponsiveDotSpark";
import styles from "./HeroCards.module.css";
import {
  type HeroIntelligenceData,
  type HeroIntelMover,
  resolveIntelTokenHref,
} from "./HeroIntelCards";

const MOVE_DOTS = 8;
const CORE_CATS = TOKEN_CATEGORIES.filter((c) => c.id !== "stable").slice(0, 5);

export type FrameProps = {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly note: string;
  readonly cta?: readonly [string, string];
  readonly big?: ReactNode;
  readonly sub?: ReactNode;
  readonly children: ReactNode;
};

export function CardFrame({ id, title, tag, note, cta, big, sub, children }: FrameProps) {
  return (
    <section className={styles["card"]} aria-labelledby={id}>
      <div className={styles["head"]}>
        <h2 id={id} className={styles["title"]}>
          {title}
        </h2>
        <span className={styles["tag"]}>{tag}</span>
      </div>
      {big !== undefined ? (
        <div className={styles["heroFigure"]}>
          <span className={styles["big"]}>{big}</span>
          <span className={styles["sub"]}>{sub}</span>
        </div>
      ) : null}
      {children}
      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>{note}</p>
        {cta ? (
          <Link href={cta[0]} className={styles["primaryBtn"]} prefetch={false}>
            {cta[1]}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

export function StatTiles({ items }: { readonly items: readonly (readonly [string, string])[] }) {
  return (
    <dl className={items.length === 3 ? styles["statsThree"] : styles["stats"]}>
      {items.map(([term, val]) => (
        <div key={term} className={styles["statBox"]}>
          <dt className={styles["statTerm"]}>{term}</dt>
          <dd className={styles["statVal"]}>{val}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MarketTodayCard({
  pulse,
  tokens = [],
  intelligence = null,
}: {
  readonly pulse: MarketPulse;
  readonly tokens?: readonly EnrichedToken[];
  readonly intelligence?: HeroIntelligenceData | null;
}) {
  const g = intelligence?.global ?? null;
  const solUp = intelligence?.solSentiment?.upPct ?? null;
  const solDom = g?.solDominancePct ?? null;
  const hasGlobal = g?.totalMarketCapUsd != null;
  const stats: (readonly [string, string])[] = [
    ["24h volume", formatCompact(pulse.totalVolume24h)],
    ["Market cap", formatCompact(pulse.totalMarketCap)],
    ...(hasGlobal
      ? ([["SOL dominance", solDom !== null ? `${solDom.toFixed(1)}%` : "—"]] as const)
      : []),
  ];
  const sentimentClass =
    solUp !== null && solUp >= 50 ? styles["sentimentUp"] : styles["sentimentDown"];

  return (
    <CardFrame
      id="hcard-pulse"
      title="Market pulse & sentiment"
      tag={hasGlobal ? "Live" : "24h"}
      note="Global macro via CoinGecko. Solana breadth excludes stablecoins."
      cta={["/explore?tab=markets", "Market Data →"]}
      big={
        hasGlobal ? (
          <>
            {formatCompact(g.totalMarketCapUsd)}{" "}
            <ChangeBadge value={g.marketCapChange24hPct} variant="arrow" />
          </>
        ) : (
          <ChangeBadge value={pulse.weightedChange24h} variant="arrow" />
        )
      }
      sub={
        hasGlobal ? (
          <>
            Global cap{solDom !== null ? ` · SOL ${solDom.toFixed(1)}% dom` : ""}{" "}
            {solUp !== null ? (
              <span className={cx(styles["sentimentPill"], sentimentClass)}>
                SOL {Math.round(solUp)}% bullish
              </span>
            ) : null}
          </>
        ) : (
          <>
            <span className={styles["up"]}>{pulse.upCount} up</span> ·{" "}
            <span className={styles["down"]}>{pulse.downCount} down</span> of {pulse.marks.length}{" "}
            tokens
          </>
        )
      }
    >
      <figure className={styles["fieldBox"]}>
        <span className={styles["fieldLabel"]}>
          Solana breadth · <span className={styles["up"]}>{pulse.upCount} up</span> ·{" "}
          <span className={styles["down"]}>{pulse.downCount} down</span>
        </span>
        <DotMeter
          count={pulse.marks.length}
          marks={pulse.marks}
          label={`${pulse.upCount} up, ${pulse.downCount} down of ${pulse.marks.length} non-stable tokens`}
        />
      </figure>
      {tokens.length > 0 ? (
        <ul className={styles["types"]} aria-label="Each category's move today">
          {CORE_CATS.map((cat) => (
            <li key={cat.id}>
              <Link href={`/explore?cat=${cat.id}`} className={styles["typeChip"]} prefetch={false}>
                <span>{cat.label}</span>
                <ChangeBadge value={categoryIndex(tokens, cat.id).change24h} variant="arrow" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <StatTiles items={stats} />
    </CardFrame>
  );
}

function MoverColumn(p: {
  title: string;
  dir: "up" | "down";
  list: readonly EnrichedToken[];
  cgList: readonly HeroIntelMover[];
  topAbs: number;
}) {
  const [lead, ...solRest] = p.list.slice(0, 4);
  const cgRows = p.cgList.slice(0, lead ? 3 : 4);
  const sideTone = p.dir === "up" ? styles["sideUp"] : styles["sideDown"];
  return (
    <div className={styles["side"]}>
      <h3 className={cx(styles["sideTitle"], sideTone)}>{p.title}</h3>
      {!lead && cgRows.length === 0 ? (
        <p className={styles["emptyNote"]}>
          No {p.dir === "up" ? "gainers" : "decliners"} right now.
        </p>
      ) : (
        <>
          {lead ? (
            <Link href={tokenPath(lead.symbol)} className={styles["moverLead"]} prefetch={false}>
              <span className={styles["leadHead"]}>
                <TokenLogo url={lead.logoUrl} mint={lead.mint} symbol={lead.symbol} size={32} />
                <span className={styles["moverId"]}>
                  <span className={styles["moverSym"]}>{lead.symbol}</span>
                  <span className={styles["moverPrice"]}>{formatUsd(lead.priceUsd)}</span>
                </span>
                <ChangeBadge value={lead.change24hPct} variant="arrow" />
              </span>
              <ResponsiveDotSpark
                values={lead.sparkline24h ?? lead.sparkline7d}
                change={lead.change24hPct}
                size="mini"
                defaultWidth={480}
                defaultHeight={48}
                className={styles["leadChart"] ?? ""}
                label={`24-hour trend for ${lead.symbol}`}
              />
            </Link>
          ) : null}
          {cgRows.length > 0 ? (
            <ol className={styles["miniList"]} start={lead ? 2 : 1}>
              {cgRows.map((m) => (
                <li key={m.id}>
                  <Link
                    href={resolveIntelTokenHref(m, "/explore?tab=rankings#gainers")}
                    className={styles["miniRow"]}
                    prefetch={false}
                  >
                    <TokenLogo url={m.logoUrl} mint={m.solanaMint} symbol={m.symbol} size={20} />
                    <span className={styles["moverSym"]}>{m.symbol}</span>
                    <span className={styles["moverPrice"]}>{formatUsd(m.priceUsd)}</span>
                    <ChangeBadge value={m.change24hPct} variant="arrow" />
                  </Link>
                </li>
              ))}
            </ol>
          ) : solRest.length > 0 ? (
            <ol className={styles["miniList"]} start={2}>
              {solRest.map((t) => {
                const fill =
                  p.topAbs > 0 ? (Math.abs(t.change24hPct ?? 0) / p.topAbs) * MOVE_DOTS : 0;
                return (
                  <li key={t.mint}>
                    <Link href={tokenPath(t.symbol)} className={styles["miniRow"]} prefetch={false}>
                      <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={20} />
                      <span className={styles["moverSym"]}>{t.symbol}</span>
                      <DotMeter
                        count={MOVE_DOTS}
                        filled={fill}
                        tone={p.dir}
                        label={`${Math.round((fill / MOVE_DOTS) * 100)}% of the day's biggest move`}
                      />
                      <ChangeBadge value={t.change24hPct} variant="arrow" />
                    </Link>
                  </li>
                );
              })}
            </ol>
          ) : null}
        </>
      )}
    </div>
  );
}

export function BiggestMovesCard({
  movers,
  intelligence = null,
}: {
  readonly movers: BiggestMovers;
  readonly intelligence?: HeroIntelligenceData | null;
}) {
  const topAbs = Math.max(
    0,
    ...movers.up.slice(0, 4).map((t) => Math.abs(t.change24hPct ?? 0)),
    ...movers.down.slice(0, 4).map((t) => Math.abs(t.change24hPct ?? 0)),
  );
  return (
    <CardFrame
      id="hcard-moves"
      title="Biggest moves"
      tag="24h"
      note="Solana reviewed movers & CoinGecko 24h leaders."
      cta={["/explore?tab=rankings#gainers", "All movers →"]}
    >
      <div className={styles["sides"]}>
        <MoverColumn
          title="▲ Top gainers"
          dir="up"
          list={movers.up}
          cgList={intelligence?.gainers ?? []}
          topAbs={topAbs}
        />
        <MoverColumn
          title="▼ Top decliners"
          dir="down"
          list={movers.down}
          cgList={intelligence?.losers ?? []}
          topAbs={topAbs}
        />
      </div>
    </CardFrame>
  );
}
