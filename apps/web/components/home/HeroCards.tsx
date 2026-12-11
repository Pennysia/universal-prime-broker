import type { ProviderView } from "@upb/core/contract/meta";
import Link from "next/link";
import {
  type BiggestMovers,
  type EnrichedToken,
  formatCompact,
  formatUsd,
  type MarketPulse,
} from "../../lib/market/catalog";
import { PROVIDER_PROFILES, providerPath, tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotMeter } from "../visuals/DotMeter";
import styles from "./HeroCards.module.css";

export function MarketTodayCard({ pulse }: { readonly pulse: MarketPulse }) {
  return (
    <div className={styles["card"]}>
      <div className={styles["head"]}>
        <h2 className={styles["title"]}>Market today</h2>
        <span className={styles["tag"]}>24h</span>
      </div>

      <div className={styles["heroFigure"]}>
        <span className={styles["big"]}>{formatCompact(pulse.totalMarketCap)}</span>
        <ChangeBadge value={pulse.weightedChange24h} variant="pill" period="24h" />
      </div>

      <div className={styles["meterBox"]}>
        <span className={styles["meterLabel"]}>Market breadth</span>
        <DotMeter
          count={pulse.marks.length}
          marks={pulse.marks}
          label={`${pulse.upCount} up, ${pulse.downCount} down of ${pulse.marks.length} non-stable tokens`}
        />
        <span className={styles["sub"]}>
          <span className={styles["up"]}>{pulse.upCount} up</span> ·{" "}
          <span className={styles["down"]}>{pulse.downCount} down</span>
        </span>
      </div>

      <dl className={styles["stats"]}>
        <div className={styles["statBox"]}>
          <dt className={styles["statTerm"]}>Listed market cap</dt>
          <dd className={styles["statVal"]}>{formatCompact(pulse.totalMarketCap)}</dd>
        </div>
        <div className={styles["statBox"]}>
          <dt className={styles["statTerm"]}>24h spot volume</dt>
          <dd className={styles["statVal"]}>{formatCompact(pulse.totalVolume24h)}</dd>
        </div>
      </dl>

      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>
          Cap-weighted 24h change excludes stablecoins. Missing quotes show —.
        </p>
        <Link href="/compare" className={styles["primaryBtn"]} prefetch={false}>
          Compare tokens →
        </Link>
      </div>
    </div>
  );
}

function MoverColumn({
  title,
  dir,
  list,
}: {
  readonly title: string;
  readonly dir: "up" | "down";
  readonly list: readonly EnrichedToken[];
}) {
  return (
    <div className={styles["side"]}>
      <h3 className={cx(styles["sideTitle"], dir === "up" ? styles["sideUp"] : styles["sideDown"])}>
        {title}
      </h3>
      {list.length === 0 ? (
        <p className={styles["emptyNote"]}>
          No {dir === "up" ? "gainers" : "decliners"} right now.
        </p>
      ) : (
        <ul className={styles["moverList"]}>
          {list.slice(0, 3).map((token) => (
            <li key={token.mint}>
              <Link href={tokenPath(token.symbol)} className={styles["moverRow"]} prefetch={false}>
                <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={24} />
                <span className={styles["moverId"]}>
                  <span className={styles["moverSym"]}>{token.symbol}</span>
                  <span className={styles["moverPrice"]}>{formatUsd(token.priceUsd)}</span>
                </span>
                <ChangeBadge value={token.change24hPct} variant="arrow" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BiggestMovesCard({ movers }: { readonly movers: BiggestMovers }) {
  return (
    <div className={styles["card"]}>
      <div className={styles["head"]}>
        <h2 className={styles["title"]}>Biggest moves</h2>
        <span className={styles["tag"]}>24h</span>
      </div>

      <div className={styles["sides"]}>
        <MoverColumn title="▲ Top gainers" dir="up" list={movers.up} />
        <MoverColumn title="▼ Top decliners" dir="down" list={movers.down} />
      </div>

      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>
          Reviewed non-stable tokens ranked by observed 24h change.
        </p>
      </div>
    </div>
  );
}

export function FillAuditCard() {
  return (
    <div className={styles["card"]}>
      <div className={styles["head"]}>
        <h2 className={styles["title"]}>Fill-Quality Audit</h2>
        <span className={styles["tag"]}>Live</span>
      </div>

      <p className={styles["body"]}>
        Paste any Solana wallet address to score past swaps against historical market candles in
        basis points and dollars, with explicit uncertainty bands and fail-closed checks.
      </p>

      <dl className={styles["statsThree"]}>
        <div className={styles["statBox"]}>
          <dt className={styles["statTerm"]}>Realized cost</dt>
          <dd className={styles["statVal"]}>bps &amp; USD</dd>
        </div>
        <div className={styles["statBox"]}>
          <dt className={styles["statTerm"]}>Reference</dt>
          <dd className={styles["statVal"]}>Market candles</dd>
        </div>
        <div className={styles["statBox"]}>
          <dt className={styles["statTerm"]}>Access</dt>
          <dd className={styles["statVal"]}>Read-only</dd>
        </div>
      </dl>

      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>
          No wallet connection required. Missing candles stay unscored.
        </p>
        <Link href="/report" className={styles["primaryBtn"]} prefetch={false}>
          Audit a wallet →
        </Link>
      </div>
    </div>
  );
}

export function LiquiditySourcesCard({
  providers,
}: {
  readonly providers: readonly ProviderView[] | null;
}) {
  const enabledMap = providers ? new Map(providers.map((p) => [p.id, p.enabled])) : null;
  const activeCount = providers ? providers.filter((p) => p.enabled).length : null;

  return (
    <div className={styles["card"]}>
      <div className={styles["head"]}>
        <h2 className={styles["title"]}>{PROVIDER_PROFILES.length} Liquidity Sources</h2>
        <span className={styles["tag"]}>Live</span>
      </div>

      <div className={styles["heroFigure"]}>
        <span className={styles["big"]}>
          {activeCount !== null
            ? `${activeCount}/${PROVIDER_PROFILES.length}`
            : PROVIDER_PROFILES.length}
        </span>
        <span className={styles["sub"]}>
          {activeCount !== null
            ? "active sources quoting Solana swaps right now"
            : "aggregators, AMMs, and RFQ market makers integrated"}
        </span>
      </div>

      <ul className={styles["providerGrid"]} aria-label="Integrated liquidity sources">
        {PROVIDER_PROFILES.map((profile) => {
          const isOff = enabledMap !== null && enabledMap.get(profile.id) === false;
          return (
            <li key={profile.id}>
              <Link
                href={providerPath(profile.id)}
                className={cx(styles["providerChip"], isOff && styles["providerOff"])}
                prefetch={false}
              >
                <ProviderLogo provider={profile.id} label={profile.name} size={20} />
                <span>{profile.name}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>
          Every quote is ranked strictly by net tokens delivered to your wallet.
        </p>
        <Link href="/providers" className={styles["primaryBtn"]} prefetch={false}>
          All providers →
        </Link>
      </div>
    </div>
  );
}
