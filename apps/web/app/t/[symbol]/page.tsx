import type { TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TradeScreen } from "../../../components/trade/TradeScreen";
import { CopyAddress } from "../../../components/ui/CopyAddress";
import { TokenLogo } from "../../../components/ui/TokenLogo";
import { tokenPath } from "../../../lib/providers/catalog";
import { cx } from "../../../lib/ui/cx";
import { poolUrl, shortAddress, tokenUrl } from "../../../lib/ui/links";
import { WalletProvider } from "../../../lib/wallet/WalletProvider";
import styles from "./token.module.css";

type Props = { params: Promise<{ symbol: string }> };

function resolveToken(raw: string): TokenInfo | null {
  let key: string;
  try {
    key = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const lower = key.toLowerCase();
  return REVIEWED_TOKENS.find((t) => t.symbol.toLowerCase() === lower || t.mint === key) ?? null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params;
  const token = resolveToken(symbol);
  if (token === null) return { title: "Token not found · Pennysia" };
  return {
    title: `Trade ${token.symbol} (${token.name}) · Pennysia`,
    description: `Compare live Solana swap quotes for ${token.name} (${token.symbol}) across 11 liquidity providers with on-chain minimum output protection.`,
  };
}

/** Token detail page: identity, external links, pre-configured live swap desk, facts, safety, and token rail. */
export default async function TokenPage({ params }: Props) {
  const { symbol } = await params;
  const token = resolveToken(symbol);
  if (token === null) notFound();

  const initialPair =
    token.symbol === "USDC"
      ? { sellSymbol: "SOL", buySymbol: "USDC" }
      : { sellSymbol: "USDC", buySymbol: token.symbol };

  const solscanHref = tokenUrl(token.mint);
  const geckoPoolHref = token.referencePool === null ? null : poolUrl(token.referencePool);
  const coingeckoHref =
    token.coingeckoId === null
      ? null
      : `https://www.coingecko.com/en/coins/${encodeURIComponent(token.coingeckoId)}`;

  const checks = [
    {
      label: "Verified reviewed listing",
      detail: `Mint ${shortAddress(token.mint)} is verified in Pennysia's reviewed Solana token list.`,
    },
    {
      label: "On-chain minimum guard",
      detail:
        "Every swap transaction appends a minimum-output check and simulates before you sign.",
    },
    {
      label: "No standing approvals",
      detail: "Each signature authorizes one exact transaction with zero delegate approvals.",
    },
    ...(token.referencePool === null
      ? []
      : [
          {
            label: "Pinned reference pool",
            detail: `Market comparison and fill reports reference pool ${shortAddress(token.referencePool)} on GeckoTerminal.`,
          },
        ]),
  ];

  return (
    <main id="main" tabIndex={-1}>
      <div className={styles["crumbsRow"]}>
        <nav aria-label="Breadcrumb" className={styles["crumbs"]}>
          <Link href="/">Trade</Link>
          <span aria-hidden="true">/</span>
          <span className={styles["crumbCurrent"]} aria-current="page">
            {token.symbol}
          </span>
        </nav>
        <div className={styles["extLinks"]}>
          {solscanHref === null ? null : (
            <a
              href={solscanHref}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["extBtn"]}
            >
              {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
              <img src="/brand/sites/solscan.png" width={16} height={16} alt="" />
              Solscan
            </a>
          )}
          {coingeckoHref === null ? null : (
            <a
              href={coingeckoHref}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["extBtn"]}
            >
              {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
              <img src="/brand/sites/coingecko.png" width={16} height={16} alt="" />
              CoinGecko
            </a>
          )}
          {geckoPoolHref === null ? null : (
            <a
              href={geckoPoolHref}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["extBtn"]}
            >
              GeckoTerminal Pool ↗
            </a>
          )}
        </div>
      </div>

      <header className={styles["head"]}>
        <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={44} />
        <div className={styles["id"]}>
          <div className={styles["nameRow"]}>
            <h1 className={styles["title"]}>
              {token.name} <span className={styles["sym"]}>{token.symbol}</span>
            </h1>
            {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
            <img
              src="/brand/verified-badge.png"
              width={18}
              height={18}
              alt="Verified"
              title="Verified in Pennysia's reviewed token list"
            />
          </div>
          <CopyAddress address={token.mint} />
        </div>
      </header>

      <WalletProvider>
        <TradeScreen initialPair={initialPair} />
      </WalletProvider>

      <div className={styles["lower"]}>
        <div className={styles["infoCol"]}>
          <section className={styles["panel"]} aria-labelledby="facts-heading">
            <h2 id="facts-heading" className={styles["panelTitle"]}>
              Token details
            </h2>
            <dl className={styles["facts"]}>
              <div className={styles["factRow"]}>
                <dt>Mint address</dt>
                <dd className={styles["mono"]}>{token.mint}</dd>
              </div>
              <div className={styles["factRow"]}>
                <dt>Token program</dt>
                <dd>{token.program === "token-2022" ? "Token-2022" : "SPL Token"}</dd>
              </div>
              <div className={styles["factRow"]}>
                <dt>Decimals</dt>
                <dd>{token.decimals}</dd>
              </div>
              {token.referencePool === null ? null : (
                <div className={styles["factRow"]}>
                  <dt>Reference pool</dt>
                  <dd className={styles["mono"]}>{token.referencePool}</dd>
                </div>
              )}
              {token.coingeckoId === null ? null : (
                <div className={styles["factRow"]}>
                  <dt>CoinGecko ID</dt>
                  <dd className={styles["mono"]}>{token.coingeckoId}</dd>
                </div>
              )}
            </dl>
          </section>

          <section className={styles["panel"]} aria-labelledby="safety-heading">
            <h2 id="safety-heading" className={styles["panelTitle"]}>
              Safety & execution checks
            </h2>
            <ul className={styles["checks"]}>
              {checks.map((check) => (
                <li key={check.label} className={styles["checkItem"]}>
                  <span className={styles["checkOk"]} aria-hidden="true">
                    ✓
                  </span>
                  <div className={styles["checkBody"]}>
                    <strong>{check.label}</strong>
                    <span className={styles["checkDetail"]}>{check.detail}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside className={styles["rail"]} aria-labelledby="rail-heading">
          <div className={styles["railHead"]}>
            <h2 id="rail-heading" className={styles["panelTitle"]}>
              Reviewed tokens
            </h2>
            <span className={styles["railCount"]}>{REVIEWED_TOKENS.length}</span>
          </div>
          <ul className={styles["railList"]}>
            {REVIEWED_TOKENS.map((item) => {
              const active = item.mint === token.mint;
              return (
                <li key={item.mint}>
                  <Link
                    href={tokenPath(item.symbol)}
                    className={cx(styles["railRow"], active && styles["railRowOn"])}
                    aria-current={active ? "page" : undefined}
                  >
                    <TokenLogo url={item.logoUrl} mint={item.mint} symbol={item.symbol} size={24} />
                    <span className={styles["railText"]}>
                      <span className={styles["railName"]}>{item.name}</span>
                      <span className={styles["railSym"]}>{item.symbol}</span>
                    </span>
                    <span className={styles["railDec"]}>{item.decimals}d</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </main>
  );
}
