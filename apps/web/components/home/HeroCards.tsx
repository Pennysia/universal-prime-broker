import type { ProviderView } from "@upb/core/contract/meta";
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
import { PROVIDER_PROFILES, providerPath, tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotMeter } from "../visuals/DotMeter";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./HeroCards.module.css";

const LEAD_DOT_GRID = { cols: 40, rows: 10, scale: 0.6 } as const;
const MOVE_DOTS = 8;
const NON_STABLE_CATS = TOKEN_CATEGORIES.filter((c) => c.id !== "stable");
const STAT_AUDIT = [
  { term: "Realized cost", value: "bps & USD" },
  { term: "Reference", value: "Market candles" },
  { term: "Access", value: "Read-only" },
] as const;

type Cta = { readonly href: string; readonly label: string };
type StatItem = { readonly term: string; readonly value: string | number };

function CardFrame(p: {
  id: string;
  title: string;
  tag: string;
  note: string;
  cta?: Cta;
  figure?: { readonly big: ReactNode; readonly sub: ReactNode };
  children: ReactNode;
}) {
  return (
    <section className={styles["card"]} aria-labelledby={p.id}>
      <div className={styles["head"]}>
        <h2 id={p.id} className={styles["title"]}>
          {p.title}
        </h2>
        <span className={styles["tag"]}>{p.tag}</span>
      </div>
      {p.figure ? (
        <div className={styles["heroFigure"]}>
          <span className={styles["big"]}>{p.figure.big}</span>
          <span className={styles["sub"]}>{p.figure.sub}</span>
        </div>
      ) : null}
      {p.children}
      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>{p.note}</p>
        {p.cta ? (
          <Link href={p.cta.href} className={styles["primaryBtn"]} prefetch={false}>
            {p.cta.label}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function StatTiles({ items, cols = 2 }: { items: readonly StatItem[]; cols?: 2 | 3 }) {
  return (
    <dl className={cols === 3 ? styles["statsThree"] : styles["stats"]}>
      {items.map((item) => (
        <div key={item.term} className={styles["statBox"]}>
          <dt className={styles["statTerm"]}>{item.term}</dt>
          <dd className={styles["statVal"]}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MarketTodayCard({
  pulse,
  tokens = [],
}: {
  readonly pulse: MarketPulse;
  readonly tokens?: readonly EnrichedToken[];
}) {
  return (
    <CardFrame
      id="hcard-pulse"
      title="Market today"
      tag="24h"
      note="Weighted by market cap. Stablecoins are left out of the move and the dots."
      cta={{ href: "/compare", label: "Compare tokens →" }}
      figure={{
        big: <ChangeBadge value={pulse.weightedChange24h} variant="arrow" />,
        sub: (
          <>
            <span className={styles["up"]}>{pulse.upCount} up</span> ·{" "}
            <span className={styles["down"]}>{pulse.downCount} down</span> of {pulse.marks.length}{" "}
            tokens
          </>
        ),
      }}
    >
      <figure className={styles["fieldBox"]}>
        <span className={styles["fieldLabel"]}>Market breadth</span>
        <DotMeter
          count={pulse.marks.length}
          marks={pulse.marks}
          label={`${pulse.upCount} up, ${pulse.downCount} down of ${pulse.marks.length} non-stable tokens`}
        />
      </figure>
      {tokens.length > 0 ? (
        <ul className={styles["types"]} aria-label="Each category's move today">
          {NON_STABLE_CATS.map((cat) => (
            <li key={cat.id}>
              <Link href={`/category/${cat.slug}`} className={styles["typeChip"]} prefetch={false}>
                <span>{cat.label}</span>
                <ChangeBadge value={categoryIndex(tokens, cat.id).change24h} variant="arrow" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <StatTiles
        items={[
          { term: "24h volume", value: formatCompact(pulse.totalVolume24h) },
          { term: "Market cap", value: formatCompact(pulse.totalMarketCap) },
        ]}
      />
    </CardFrame>
  );
}

function MoverColumn(p: {
  title: string;
  dir: "up" | "down";
  list: readonly EnrichedToken[];
  topAbs: number;
}) {
  const [lead, ...rest] = p.list.slice(0, 4);
  return (
    <div className={styles["side"]}>
      <h3
        className={cx(styles["sideTitle"], p.dir === "up" ? styles["sideUp"] : styles["sideDown"])}
      >
        {p.title}
      </h3>
      {!lead ? (
        <p className={styles["emptyNote"]}>
          No {p.dir === "up" ? "gainers" : "decliners"} right now.
        </p>
      ) : (
        <>
          <Link href={tokenPath(lead.symbol)} className={styles["moverLead"]} prefetch={false}>
            <span className={styles["leadHead"]}>
              <TokenLogo url={lead.logoUrl} mint={lead.mint} symbol={lead.symbol} size={32} />
              <span className={styles["moverId"]}>
                <span className={styles["moverSym"]}>{lead.symbol}</span>
                <span className={styles["moverPrice"]}>{formatUsd(lead.priceUsd)}</span>
              </span>
              <ChangeBadge value={lead.change24hPct} variant="arrow" />
            </span>
            <DotSpark
              values={lead.sparkline24h ?? lead.sparkline7d}
              change={lead.change24hPct}
              size="mini"
              grid={LEAD_DOT_GRID}
              className={styles["leadChart"] ?? ""}
              label={`24-hour trend for ${lead.symbol}`}
            />
          </Link>
          {rest.length > 0 ? (
            <ol className={styles["miniList"]} start={2}>
              {rest.map((t) => {
                const filled =
                  p.topAbs > 0 ? (Math.abs(t.change24hPct ?? 0) / p.topAbs) * MOVE_DOTS : 0;
                return (
                  <li key={t.mint}>
                    <Link href={tokenPath(t.symbol)} className={styles["miniRow"]} prefetch={false}>
                      <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={20} />
                      <span className={styles["moverSym"]}>{t.symbol}</span>
                      <DotMeter
                        count={MOVE_DOTS}
                        filled={filled}
                        tone={p.dir}
                        label={`${Math.round((filled / MOVE_DOTS) * 100)}% of the day's biggest move`}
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

export function BiggestMovesCard({ movers }: { readonly movers: BiggestMovers }) {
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
      note="Reviewed non-stable tokens ranked by observed 24h change."
    >
      <div className={styles["sides"]}>
        <MoverColumn title="▲ Top gainers" dir="up" list={movers.up} topAbs={topAbs} />
        <MoverColumn title="▼ Top decliners" dir="down" list={movers.down} topAbs={topAbs} />
      </div>
    </CardFrame>
  );
}

export function FillAuditCard() {
  return (
    <CardFrame
      id="hcard-audit"
      title="Fill-Quality Audit"
      tag="Live"
      note="No wallet connection required. Missing candles stay unscored."
      cta={{ href: "/report", label: "Audit a wallet →" }}
      figure={{ big: "bps & USD", sub: "realized execution cost per historical swap" }}
    >
      <p className={styles["body"]}>
        Paste any Solana wallet address to score past swaps against historical market candles in
        basis points and dollars, with explicit uncertainty bands and fail-closed checks.
      </p>
      <StatTiles cols={3} items={STAT_AUDIT} />
    </CardFrame>
  );
}

const PROVIDER_MIX = [
  {
    term: "Aggregators",
    value: PROVIDER_PROFILES.filter((p) => p.category === "aggregator").length,
  },
  { term: "RFQ makers", value: PROVIDER_PROFILES.filter((p) => p.category === "rfq").length },
  { term: "AMM pools", value: PROVIDER_PROFILES.filter((p) => p.category === "amm").length },
] as const;

export function LiquiditySourcesCard({
  providers,
}: {
  readonly providers: readonly ProviderView[] | null;
}) {
  const enabledMap = providers ? new Map(providers.map((p) => [p.id, p.enabled])) : null;
  const active = providers ? providers.filter((p) => p.enabled).length : null;
  const total = PROVIDER_PROFILES.length;
  return (
    <CardFrame
      id="hcard-sources"
      title={`${total} Liquidity Sources`}
      tag="Live"
      note="Every quote is ranked strictly by net tokens delivered to your wallet."
      cta={{ href: "/providers", label: "All providers →" }}
      figure={{
        big: active !== null ? `${active}/${total}` : total,
        sub:
          active !== null
            ? "active sources quoting Solana swaps right now"
            : "aggregators, AMMs, and RFQ market makers integrated",
      }}
    >
      <ul className={styles["providerGrid"]} aria-label="Integrated liquidity sources">
        {PROVIDER_PROFILES.map((p) => (
          <li key={p.id}>
            <Link
              href={providerPath(p.id)}
              className={cx(
                styles["providerChip"],
                enabledMap?.get(p.id) === false && styles["providerOff"],
              )}
              prefetch={false}
            >
              <ProviderLogo provider={p.id} label={p.name} size={20} />
              <span>{p.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <StatTiles cols={3} items={PROVIDER_MIX} />
    </CardFrame>
  );
}
