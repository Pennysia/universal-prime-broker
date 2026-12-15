import { PROVIDER_ORDER } from "@upb/core/model/offer";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { PROVIDER_PROFILES, providerPath, tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./TokenShowcase.module.css";

const HERO_FACTS = [
  { value: String(REVIEWED_TOKENS.length), label: "tokens to swap", href: "#reviewed-tokens" },
  {
    value: String(PROVIDER_ORDER.length),
    label: "liquidity sources",
    href: "/explore?tab=providers",
  },
  { value: "0%", label: "Pennysia fee", href: "/faq?topic=fees" },
  { value: "On-chain", label: "minimum guard", href: "/faq?topic=safety" },
  { value: "Live", label: "fill-quality audit", href: "/report" },
] as const;

const TRUST_ITEMS = [
  {
    title: "Every provider competes",
    body: `${PROVIDER_ORDER.length} aggregators, AMMs, and RFQ market makers quote side by side, ranked strictly by net output to your wallet.`,
    href: "/explore?tab=providers",
    linkLabel: "See the providers",
  },
  {
    title: "Rankings aren't for sale",
    body: "No paid placements, boosts, or hidden spreads. Missing fees or stale market prices are shown explicitly — never guessed.",
    href: "/methodology",
    linkLabel: "Read the methodology",
  },
  {
    title: "Your wallet only signs",
    body: "We build, allowlist-check, and simulate every transaction on our server, and enforce your minimum output on-chain.",
    href: "/faq?topic=safety",
    linkLabel: "What is checked",
  },
  {
    title: "No Pennysia fee",
    body: "Pennysia adds zero markup to your swap. Provider fees are already inside the quoted output; beyond that you pay only network costs.",
    href: "/faq?topic=fees",
    linkLabel: "What you pay",
  },
] as const;

/** Centered Pennysia hero facts row with vertical hairline separators. */
export function HomeHeroFacts() {
  return (
    <ul className={styles["facts"]} aria-label="Pennysia in numbers">
      {HERO_FACTS.map((fact) => (
        <li key={fact.label} className={styles["fact"]}>
          <Link href={fact.href} className={styles["factLink"]}>
            <span className={styles["factVal"]}>{fact.value}</span>
            <span className={styles["factLabel"]}>{fact.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Pennysia promo cards, unfilled hairline reviewed-token cards, and "Built to be relied on" trust grid. */
export function TokenShowcase() {
  return (
    <div className={styles["stack"]}>
      <div className={styles["promoRow"]}>
        <div className={cx(styles["promo"], styles["promoGreen"])}>
          <div className={styles["promoStrip"]}>
            <span className={styles["promoLead"]}>Fill-Quality Audit</span>
            <span className={styles["promoSep"]} aria-hidden="true" />
            <span className={styles["promoNote"]}>Score past Solana swaps vs market candles</span>
            <Link href="/report" className={styles["promoCta"]}>
              See more ›
            </Link>
          </div>
          <div className={styles["promoInner"]}>
            <p className={styles["promoBody"]}>
              Paste any Solana wallet address to measure realized execution cost in basis points and
              dollars against CoinGecko and GeckoTerminal candles, with explicit uncertainty bands
              and fail-closed guards.
            </p>
            <Link href="/report" className={styles["promoAction"]}>
              Open Fill Report →
            </Link>
          </div>
        </div>

        <div className={cx(styles["promo"], styles["promoViolet"])}>
          <div className={styles["promoStrip"]}>
            <span className={styles["promoLead"]}>
              {PROVIDER_PROFILES.length} Liquidity Sources
            </span>
            <span className={styles["promoSep"]} aria-hidden="true" />
            <span className={styles["promoNote"]}>Aggregators, AMMs, and RFQ makers</span>
            <Link href="/explore?tab=providers" className={styles["promoCta"]}>
              See more ›
            </Link>
          </div>
          <div className={styles["promoInner"]}>
            <div className={styles["providerRow"]}>
              {PROVIDER_PROFILES.slice(0, 6).map((p) => (
                <Link
                  key={p.id}
                  href={providerPath(p.id)}
                  className={styles["providerChip"]}
                  title={p.name}
                >
                  <ProviderLogo provider={p.id} label={p.name} size={20} />
                  <span>{p.name}</span>
                </Link>
              ))}
            </div>
            <Link href="/explore?tab=providers" className={styles["promoAction"]}>
              Explore all {PROVIDER_PROFILES.length} providers →
            </Link>
          </div>
        </div>

        <div className={cx(styles["promo"], styles["promoTeal"])}>
          <div className={styles["promoStrip"]}>
            <span className={styles["promoLead"]}>Exact-Bytes Security</span>
            <span className={styles["promoSep"]} aria-hidden="true" />
            <span className={styles["promoNote"]}>No standing approvals, ever</span>
            <Link href="/faq?topic=safety" className={styles["promoCta"]}>
              See more ›
            </Link>
          </div>
          <div className={styles["promoInner"]}>
            <p className={styles["promoBody"]}>
              Each provider hands back one swap instruction. Pennysia verifies it against an
              allowlist, appends your on-chain minimum guard, simulates it, and submits only the
              exact bytes you signed.
            </p>
            <Link href="/status" className={styles["promoAction"]}>
              Check live status →
            </Link>
          </div>
        </div>
      </div>

      <section id="reviewed-tokens" className={styles["section"]} aria-labelledby="tokens-heading">
        <div className={styles["sectionHead"]}>
          <h2 id="tokens-heading">Explore reviewed tokens</h2>
          <Link href="/explore?tab=providers" className={styles["moreLink"]}>
            Compare across {PROVIDER_ORDER.length} providers →
          </Link>
        </div>
        <ul className={styles["grid"]}>
          {REVIEWED_TOKENS.map((token) => (
            <li key={token.mint}>
              <Link href={tokenPath(token.symbol)} className={styles["tcard"]}>
                <div className={styles["tcardHead"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={40}
                  />
                  <div className={styles["tcardId"]}>
                    <span className={styles["tcardNameRow"]}>
                      <span className={styles["tcardName"]}>{token.name}</span>
                      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
                      <img
                        className={styles["verified"]}
                        src="/brand/verified-badge.png"
                        width={18}
                        height={18}
                        alt="Verified"
                      />
                    </span>
                    <span className={styles["tcardSym"]}>{token.symbol}</span>
                  </div>
                </div>
                <div className={styles["tcardMeta"]}>
                  <span className={styles["mono"]}>{shortAddress(token.mint)}</span>
                  <span className={styles["tcardSep"]} aria-hidden="true" />
                  <span>{token.program === "token-2022" ? "Token-2022" : "SPL"}</span>
                  <span className={styles["tcardSep"]} aria-hidden="true" />
                  <span>{token.decimals} dec</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles["section"]} aria-labelledby="trust-heading">
        <h2 id="trust-heading">Built to be relied on</h2>
        <ul className={styles["trustGrid"]}>
          {TRUST_ITEMS.map((item) => (
            <li key={item.title} className={styles["trustItem"]}>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
              <Link href={item.href}>{item.linkLabel}</Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
