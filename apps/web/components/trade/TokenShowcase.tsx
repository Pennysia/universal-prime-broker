import { PROVIDER_ORDER } from "@upb/core/model/offer";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { tokenPath } from "../../lib/providers/catalog";
import { shortAddress } from "../../lib/ui/links";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./TokenShowcase.module.css";

const HIGHLIGHTS = [
  {
    label: "Liquidity providers",
    value: String(PROVIDER_ORDER.length),
    note: "Aggregators, AMMs, and RFQ market makers compared per swap",
    href: "/providers",
  },
  {
    label: "Reviewed tokens",
    value: String(REVIEWED_TOKENS.length),
    note: "Verified mints with pinned GeckoTerminal reference pools",
    href: "/t/SOL",
  },
  {
    label: "Pennysia fee",
    value: "0%",
    note: "Zero platform markup; rankings are never for sale",
    href: "/how-it-works#fees",
  },
  {
    label: "Fill-quality audit",
    value: "Live",
    note: "Score any Solana wallet's past swaps against market candles",
    href: "/report",
  },
] as const;

/** Pennysia overview strip and reviewed token card grid below the swap desk. */
export function TokenShowcase() {
  return (
    <div className={styles["stack"]}>
      <section className={styles["section"]} aria-labelledby="highlights-heading">
        <div className={styles["sectionHead"]}>
          <h2 id="highlights-heading">Execution overview</h2>
          <Link href="/how-it-works" className={styles["moreLink"]}>
            How it works →
          </Link>
        </div>
        <div className={styles["stats"]}>
          {HIGHLIGHTS.map((item) => (
            <Link key={item.label} href={item.href} className={styles["stat"]}>
              <span className={styles["statLabel"]}>{item.label}</span>
              <span className={styles["statValue"]}>{item.value}</span>
              <span className={styles["statNote"]}>{item.note}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className={styles["section"]} aria-labelledby="tokens-heading">
        <div className={styles["sectionHead"]}>
          <div>
            <h2 id="tokens-heading">Reviewed Solana tokens</h2>
            <p className={styles["sub"]}>
              Every token below has its mint, decimals, program, and reference pool verified.
            </p>
          </div>
          <Link href="/providers" className={styles["moreLink"]}>
            View all {PROVIDER_ORDER.length} providers →
          </Link>
        </div>
        <ul className={styles["grid"]}>
          {REVIEWED_TOKENS.map((token) => (
            <li key={token.mint}>
              <Link href={tokenPath(token.symbol)} className={styles["card"]}>
                <div className={styles["cardHead"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={40}
                  />
                  <div className={styles["id"]}>
                    <span className={styles["nameRow"]}>
                      <span className={styles["name"]}>{token.name}</span>
                      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
                      <img
                        className={styles["verified"]}
                        src="/brand/verified-badge.png"
                        width={15}
                        height={15}
                        alt="Verified"
                      />
                    </span>
                    <span className={styles["symbol"]}>{token.symbol}</span>
                  </div>
                  <span className={styles["open"]} aria-hidden="true">
                    Trade →
                  </span>
                </div>
                <div className={styles["meta"]}>
                  <span className={styles["mono"]}>{shortAddress(token.mint)}</span>
                  <span>
                    {token.program === "token-2022" ? "Token-2022" : "SPL"} · {token.decimals} dec
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
