import { INDEX_LAG_MS, MAX_AGE_MS } from "@upb/core/model/observed";
import {
  BAND_FLOOR_CENTI_BPS,
  DUST_USD,
  IMPLAUSIBLE_BAND_FACTOR,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_FLAT_POINTS,
  MIN_REFERENCE_RESERVE_USD,
} from "@upb/core/report-math";
import type { ReactNode } from "react";
import styles from "./GuidePage.module.css";

const usdWhole = (e18: bigint) =>
  `$${(e18 / 10n ** 18n).toString().replace(/\B(?=(\d{3})+$)/g, ",")}`;
const bpsWhole = (centi: bigint) => `${(centi / 100n).toString()} bps`;
const pctWhole = (centi: bigint) => `${(centi / 10_000n).toString()}%`;

const FAQ_ITEMS: readonly { readonly q: string; readonly a: string }[] = [
  {
    q: "How do I sign in and fund my wallet?",
    a: "Sign in with Email, Google, or Apple to get a dedicated self-custodial Solana wallet protected by Privy. Deposit SOL or SPL tokens from any exchange or wallet, and export your private key anytime from the account menu.",
  },
  {
    q: "Does Pennysia ever hold my funds or private keys?",
    a: "Never. Keys stay under your control, every order signs one exact simulated transaction, and there are no standing token approvals or custodial balances.",
  },
  {
    q: "Why did my quote expire or revert on-chain?",
    a: "Quotes expire quickly so you never sign stale prices. If the market moves below your signed minimum before landing, the on-chain guard reverts the swap and your input tokens stay in your wallet.",
  },
  {
    q: "Why are some rows unscored in Fill Report?",
    a: "Pennysia fails closed instead of guessing. Low-liquidity pools, wide candle bands, dust trades, or missing fresh candles display the exact reason rather than a fabricated score.",
  },
];

const TROUBLE_ITEMS: readonly { readonly code: string; readonly text: string }[] = [
  {
    code: "EXPIRED",
    text: "Quote window closed before signing. Nothing was broadcast—refresh and confirm again.",
  },
  {
    code: "SIMULATION",
    text: "Pre-sign policy check or Solana RPC simulation rejected the route. Pick another provider or retry.",
  },
  {
    code: "PENDING",
    text: "Inspect the order link or Solscan before resubmitting; Solana blockhashes expire in 1–2 minutes.",
  },
];

function Faq({ q, children }: { readonly q: string; readonly children: ReactNode }) {
  return (
    <details className={styles["faqItem"]}>
      <summary className={styles["faqQ"]}>
        <span>{q}</span>
        <svg
          className={styles["plus"]}
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </summary>
      <div className={styles["faqA"]}>{children}</div>
    </details>
  );
}

/** Sections 04–06 of Guide & FAQ: Methodology ledger, FAQ accordions, and Troubleshooting. */
export function GuideReferenceSections({
  spotCount,
  perpsCount,
}: {
  readonly spotCount: number;
  readonly perpsCount: number;
}) {
  return (
    <>
      <section id="methodology" className={styles["section"]} aria-labelledby="h-methodology">
        <div className={styles["secHead"]}>
          <span className={styles["secTag"]}>04 / Methodology</span>
          <h2 id="h-methodology" className={styles["secTitle"]}>
            Sources, ranking &amp; scoring rules
          </h2>
        </div>
        <dl className={styles["ledger"]}>
          <div className={styles["ledgerRow"]}>
            <dt>Venues</dt>
            <dd>
              <span className={styles["mono"]}>{spotCount}</span> spot liquidity sources and{" "}
              <span className={styles["mono"]}>{perpsCount}</span> perpetual futures venues.
              Rankings are never sold, boosted, or sponsored.
            </dd>
          </div>
          <div className={styles["ledgerRow"]}>
            <dt>Market feeds</dt>
            <dd>
              Spot references, screener pools, and candles come from CoinGecko and GeckoTerminal
              (memory-cached <span className={styles["mono"]}>&le; 24h</span>, never written to
              disk). Balances, rent, and simulations come live from Solana RPC.
            </dd>
          </div>
          <div className={styles["ledgerRow"]}>
            <dt>Offer ranking</dt>
            <dd>
              Net output first whenever all fees price against a fresh CoinGecko quote (
              <span className={styles["mono"]}>&le; {MAX_AGE_MS.shopGate / 1000}s</span> old). If
              any fee cannot be priced, the book switches to gross ranking and labels it explicitly.
              All token math runs in exact integer units end to end.
            </dd>
          </div>
          <div className={styles["ledgerRow"]}>
            <dt>Fill cascade</dt>
            <dd>
              1s candles (<span className={styles["mono"]}>&le; {MAX_AGE_MS.report1s / 1000}s</span>
              ), then 1m candles (
              <span className={styles["mono"]}>&le; {MAX_AGE_MS.report1m / 1000}s</span>), then
              prior trades (
              <span className={styles["mono"]}>&le; {MAX_AGE_MS.reportTrade / 1000}s</span>) after a{" "}
              <span className={styles["mono"]}>{INDEX_LAG_MS / 1000}s</span> finality lag. Band
              floors:{" "}
              <span className={styles["mono"]}>{bpsWhole(BAND_FLOOR_CENTI_BPS.candles)}</span> (
              {MIN_FLAT_POINTS}+ points) or{" "}
              <span className={styles["mono"]}>{bpsWhole(BAND_FLOOR_CENTI_BPS.prior_trade)}</span>{" "}
              for prior trades.
            </dd>
          </div>
          <div className={styles["ledgerRow"]}>
            <dt>Unscored guards</dt>
            <dd>
              Rows remain unscored (with exact reason) if pool reserve{" "}
              <span className={styles["mono"]}>&lt; {usdWhole(MIN_REFERENCE_RESERVE_USD)}</span>,
              band <span className={styles["mono"]}>&gt; {pctWhole(MAX_BAND_CENTI_BPS)}</span>, sell
              value <span className={styles["mono"]}>&lt; {usdWhole(DUST_USD)}</span>, or gap
              exceeds{" "}
              <span className={styles["mono"]}>
                max({IMPLAUSIBLE_BAND_FACTOR}&times; band, {pctWhole(IMPLAUSIBLE_FLOOR_CENTI_BPS)})
              </span>
              .
            </dd>
          </div>
        </dl>
      </section>

      <section id="faq" className={styles["section"]} aria-labelledby="h-faq">
        <div className={styles["secHead"]}>
          <span className={styles["secTag"]}>05 / FAQ</span>
          <h2 id="h-faq" className={styles["secTitle"]}>
            Common questions
          </h2>
        </div>
        <div className={styles["faq"]}>
          {FAQ_ITEMS.map((item) => (
            <Faq key={item.q} q={item.q}>
              <p>{item.a}</p>
            </Faq>
          ))}
        </div>
      </section>

      <section id="trouble" className={styles["section"]} aria-labelledby="h-trouble">
        <div className={styles["secHead"]}>
          <span className={styles["secTag"]}>06 / Troubleshooting</span>
          <h2 id="h-trouble" className={styles["secTitle"]}>
            When an order doesn&apos;t land
          </h2>
        </div>
        <ul className={styles["troubleList"]}>
          {TROUBLE_ITEMS.map((item) => (
            <li key={item.code} className={styles["troubleRow"]}>
              <span className={styles["codeTag"]}>{item.code}</span>
              <p className={styles["troubleText"]}>{item.text}</p>
            </li>
          ))}
        </ul>
        <p className={styles["verifyNote"]}>
          Verify any settlement on Solscan with its public signature. Never share your private key
          or recovery phrase.
        </p>
      </section>
    </>
  );
}
