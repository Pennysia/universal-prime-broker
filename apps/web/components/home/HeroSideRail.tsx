import type { ProviderView } from "@upb/core/contract/meta";
import Link from "next/link";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { PROVIDER_PROFILES, providerPath, tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TokenLogo } from "../ui/TokenLogo";
import { CardFrame, StatTiles } from "./HeroCards";
import cardStyles from "./HeroCards.module.css";
import styles from "./HeroSpotlight.module.css";

const FALLBACK_HOT_SYMBOLS = ["ETH", "SOL", "ZEC", "HYPE", "CBBTC"] as const;
const VENUE_STATS = [
  ["Spot providers", `${PROVIDER_PROFILES.length}`],
  ["Direct AMMs", "12"],
  ["Perps venues", "3 · 199 mkts"],
] as const;

/** Picks top 5 non-stable tokens by 24h volume, falling back to flagship symbols before load. */
export function selectHotTokens(tokens: readonly EnrichedToken[]): EnrichedToken[] {
  const nonStables = tokens.filter((t) => t.category !== "stable");
  const withVol = nonStables.filter((t) => t.volume24hUsd !== null && t.volume24hUsd > 0);
  if (withVol.length >= 5) {
    return [...withVol].sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)).slice(0, 5);
  }
  const picked: EnrichedToken[] = [];
  for (const sym of FALLBACK_HOT_SYMBOLS) {
    const match = nonStables.find((t) => t.symbol.toUpperCase() === sym);
    if (match) picked.push(match);
  }
  for (const t of nonStables) {
    if (picked.length >= 5) break;
    if (!picked.some((p) => p.mint === t.mint)) picked.push(t);
  }
  return picked.slice(0, 5);
}

/** Slide 5 overview showing 15 spot providers, 12 direct AMMs, and 3 perps venues (199 markets). */
export function LiquidityPerpsSlide({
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
      title="Liquidity & Perps"
      tag="Live"
      note="15 spot providers, 12 direct Solana AMMs & 3 perps venues (199 markets)."
      cta={["/providers", "All providers →"]}
      big={active !== null ? `${active}/${total}` : `${total} Spot`}
      sub={
        active !== null
          ? "active spot sources · 12 direct AMMs · 3 perps venues"
          : "spot providers · 12 direct AMMs · 3 perps venues"
      }
    >
      <ul className={cardStyles["providerGrid"]} aria-label="Integrated liquidity sources">
        {PROVIDER_PROFILES.map((p) => (
          <li key={p.id}>
            <Link
              href={providerPath(p.id)}
              className={cx(
                cardStyles["providerChip"],
                enabledMap?.get(p.id) === false && cardStyles["providerOff"],
              )}
              prefetch={false}
            >
              <ProviderLogo provider={p.id} label={p.name} size={20} />
              <span>{p.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <StatTiles items={VENUE_STATS} />
    </CardFrame>
  );
}

/** Right-hand 340px Hero side rail with calm promo cards, ranked Hot tokens, and Explore all CTA. */
export function HeroSideRail({ tokens }: { readonly tokens: readonly EnrichedToken[] }) {
  const hot = selectHotTokens(tokens);

  return (
    <aside className={styles["rail"]} aria-label="Featured highlights and trending tokens">
      <div className={styles["promoGroup"]}>
        <Link href="/perps" className={styles["promoPrimary"]} prefetch={false}>
          <span className={styles["promoTitle"]}>Spot &amp; Perps Prime Broker</span>
          <span className={styles["promoSub"]}>
            15 spot sources · 199 live perps markets · 0% fee
          </span>
        </Link>

        <Link href="/report" className={styles["promoAccent"]} prefetch={false}>
          <span className={styles["promoTitleRow"]}>
            <svg
              className={styles["promoIcon"]}
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3l2.2 5.2L19.5 10l-5.3 1.8L12 17l-2.2-5.2L4.5 10l5.3-1.8L12 3z" />
            </svg>
            <span className={styles["promoTitle"]}>Fill-Quality Audit</span>
          </span>
          <span className={styles["promoSub"]}>
            Score past Solana swaps against real market candles
          </span>
        </Link>
      </div>

      <section className={styles["hotSection"]} aria-labelledby="trending-tokens-title">
        <Link href="/category/trending" className={styles["hotHead"]} prefetch={false}>
          <svg
            className={styles["hotHeadIcon"]}
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M12.7 2.4c.5 3.1-1.3 5-2.6 6.4-1.2 1.2-2.1 2.4-2.1 4.1 0 2.3 1.8 4.1 4 4.1s4-1.8 4-4.1c0-1.1-.4-2.1-1.1-3 .9.4 2.6 1.8 2.6 4.7 0 3.7-2.9 6.9-6.5 6.9S4.5 18.6 4.5 14.5c0-3.7 2.5-6.6 5.2-9 1.1-1 2.2-2 3-3.1z" />
          </svg>
          <h2 id="trending-tokens-title" className={styles["hotTitle"]}>
            Trending
          </h2>
          <span className={styles["hotChev"]} aria-hidden="true">
            ›
          </span>
        </Link>

        <ol className={styles["hotList"]}>
          {hot.map((token, idx) => (
            <li key={token.mint}>
              <Link href={tokenPath(token.symbol)} className={styles["hotRow"]} prefetch={false}>
                <span className={styles["hotRank"]}>{idx + 1}</span>
                <span className={styles["hotToken"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={20}
                  />
                  <span className={styles["hotSym"]}>{token.symbol}</span>
                </span>
                <span className={styles["hotVol"]}>
                  {token.volume24hUsd !== null ? `${formatCompact(token.volume24hUsd)} today` : "—"}
                </span>
                <svg
                  className={styles["flameIcon"]}
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M12.5 2.2c.7 3.4 3.4 5.5 5 7.7 1.2 1.7 2 3.6 2 5.5a7.5 7.5 0 0 1-15 0c0-2.6 1.2-4.8 2.8-6.4.1 1.9.8 3.2 2.1 3.8-.5-3.9.9-7.5 3.1-10.6Z" />
                </svg>
                <span className={styles["hotRowChev"]} aria-hidden="true">
                  ›
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <Link href="/markets" className={styles["exploreBtn"]} prefetch={false}>
        Explore all
      </Link>
    </aside>
  );
}
