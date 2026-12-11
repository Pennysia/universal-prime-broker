import type { TokenInfo } from "@upb/core/model/amount";
import Link from "next/link";
import { poolUrl, shortAddress, tokenUrl } from "../../lib/ui/links";
import { categoryMetaFor } from "./amount-math";
import styles from "./TokenInfoPanels.module.css";

/** About tab content: structured definition list of token metadata and explorer links. */
export function TokenAboutPanel({ token }: { readonly token: TokenInfo }) {
  const category = categoryMetaFor(token.symbol);
  const solscanHref = tokenUrl(token.mint);
  const geckoPoolHref = token.referencePool === null ? null : poolUrl(token.referencePool);
  const coingeckoHref =
    token.coingeckoId === null
      ? null
      : `https://www.coingecko.com/en/coins/${encodeURIComponent(token.coingeckoId)}`;

  return (
    <div className={styles["panel"]}>
      <h2 className={styles["panelTitle"]}>Token details</h2>
      <dl className={styles["facts"]}>
        <div className={styles["factRow"]}>
          <dt>Category</dt>
          <dd>
            <Link href={`/category/${category.slug}`} className={styles["link"]}>
              {category.label}
            </Link>
          </dd>
        </div>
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
        <div className={styles["factRow"]}>
          <dt>Explorers</dt>
          <dd className={styles["explorers"]}>
            {solscanHref === null ? null : (
              <a
                href={solscanHref}
                target="_blank"
                rel="noopener noreferrer"
                className={styles["link"]}
              >
                Solscan ↗
              </a>
            )}
            {coingeckoHref === null ? null : (
              <a
                href={coingeckoHref}
                target="_blank"
                rel="noopener noreferrer"
                className={styles["link"]}
              >
                CoinGecko ↗
              </a>
            )}
            {geckoPoolHref === null ? null : (
              <a
                href={geckoPoolHref}
                target="_blank"
                rel="noopener noreferrer"
                className={styles["link"]}
              >
                GeckoTerminal Pool ↗
              </a>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

/** Safety tab content: Pennysia's green check rows documenting execution and listing guards. */
export function TokenSafetyPanel({ token }: { readonly token: TokenInfo }) {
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
    <div className={styles["panel"]}>
      <h2 className={styles["panelTitle"]}>Safety & execution checks</h2>
      <ul className={styles["checks"]}>
        {checks.map((check) => (
          <li key={check.label} className={styles["checkItem"]}>
            <span className={styles["checkOk"]} aria-hidden="true">
              ✓
            </span>
            <div className={styles["checkBody"]}>
              <strong className={styles["checkLabel"]}>{check.label}</strong>
              <span className={styles["checkDetail"]}>{check.detail}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
