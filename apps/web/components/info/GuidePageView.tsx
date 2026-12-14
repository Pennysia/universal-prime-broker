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
import Link from "next/link";
import type { ReactNode } from "react";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { PERPS_VENUE_META } from "../providers/ExecutionLayers";
import styles from "./info.module.css";

const usdWhole = (e18: bigint) =>
  `$${(e18 / 10n ** 18n).toString().replace(/\B(?=(\d{3})+$)/g, ",")}`;
const bpsWhole = (centi: bigint) => `${(centi / 100n).toString()} bps`;
const pctWhole = (centi: bigint) => `${(centi / 10_000n).toString()}%`;

function Faq({ q, children }: { readonly q: string; readonly children: ReactNode }) {
  return (
    <details className={styles["faqItem"]}>
      <summary className={styles["faqQ"]}>
        <span>{q}</span>
        <svg
          className={styles["chev"]}
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="m3 4.5 3 3 3-3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </summary>
      <div className={styles["faqA"]}>{children}</div>
    </details>
  );
}

/** Unified Guide & FAQ combining How it works, Safety & Fees, Data & Methodology, and Help/FAQ. */
export function GuidePageView() {
  const spotCount = PROVIDER_PROFILES.length;
  const perpsCount = PERPS_VENUE_META.length;

  return (
    <article className={styles["prose"]}>
      <header className={styles["header"]}>
        <h1>Guide &amp; FAQ</h1>
        <p className={styles["lede"]}>
          How Pennysia routes across {spotCount} spot sources and {perpsCount} perps venues,
          enforces your minimum output on-chain, and audits fills with zero platform markup.
        </p>
        <nav className={styles["jumpBar"]} aria-label="Guide sections">
          <a href="#overview" className={styles["jumpPill"]}>
            How it works
          </a>
          <a href="#safety" className={styles["jumpPill"]}>
            Safety &amp; Fees
          </a>
          <a href="#methodology" className={styles["jumpPill"]}>
            Methodology
          </a>
          <a href="#faq" className={styles["jumpPill"]}>
            FAQ &amp; Help
          </a>
        </nav>
      </header>

      <section className={styles["section"]} aria-labelledby="overview">
        <h2 id="overview">How it works</h2>
        <div className={styles["stepGrid"]}>
          <div className={styles["stepCard"]}>
            <span className={styles["stepNum"]}>1</span>
            <h3>Compare every venue live</h3>
            <p>
              Aggregators, direct AMMs, RFQ makers, and perps venues quote concurrently. Spot offers
              rank strictly by net output to your wallet after network and protocol fees.
            </p>
          </div>
          <div className={styles["stepCard"]}>
            <span className={styles["stepNum"]}>2</span>
            <h3>Simulate &amp; sign exact bytes</h3>
            <p>
              Our server builds, allowlist-checks, appends an on-chain minimum-output guard, and
              simulates your transaction. You review exact simulated output before signing.
            </p>
          </div>
          <div className={styles["stepCard"]}>
            <span className={styles["stepNum"]}>3</span>
            <h3>Audit fills anytime</h3>
            <p>
              Open <Link href="/report">Fill Report</Link> for any Solana wallet to benchmark past
              swaps against CoinGecko and GeckoTerminal candles with explicit uncertainty bands.
            </p>
          </div>
        </div>
      </section>

      <div className={styles["twoCol"]}>
        <section className={styles["cardPanel"]} aria-labelledby="safety">
          <h2 id="safety">Safety guarantees</h2>
          <ul className={styles["compactList"]}>
            <li>
              <strong>On-chain minimum guard:</strong> Reverts automatically if output would drop
              below your signed slippage floor.
            </li>
            <li>
              <strong>Exact server bytes:</strong> Submit only accepts a signature over the exact
              simulated message bytes stored by our server.
            </li>
            <li>
              <strong>No standing approvals:</strong> Never adds a token delegate, changes an owner,
              or sets close authority away from your wallet.
            </li>
            <li>
              <strong>Self-custodial wallet:</strong> Sign in with Email, Google, or Apple to get a
              Privy-protected Solana wallet you control and can export anytime.
            </li>
            <li>
              <strong>Fail closed:</strong> Missing fees, stale prices, or failed simulations show
              explicitly—never guessed.
            </li>
          </ul>
        </section>

        <section className={styles["cardPanel"]} aria-labelledby="fees">
          <h2 id="fees">Fees &amp; pricing</h2>
          <ul className={styles["compactList"]}>
            <li>
              <strong>0% Pennysia fee:</strong> Pennysia adds zero platform markup on spot swaps or
              perps orders.
            </li>
            <li>
              <strong>Capped provider fees (&le; 1%):</strong> Any integrator or protocol fee is
              capped at 1%, already deducted inside quoted output, and shown per offer.
            </li>
            <li>
              <strong>Solana network fees:</strong> Base + priority fees are itemized before you
              sign so offers compare net of gas.
            </li>
            <li>
              <strong>First-time token account rent:</strong> Receiving a new SPL token reserves a
              refundable rent deposit (~0.002 SOL, read live from RPC).
            </li>
          </ul>
        </section>
      </div>

      <section className={styles["section"]} aria-labelledby="methodology">
        <h2 id="methodology">Data &amp; methodology</h2>
        <dl className={styles["facts"]}>
          <div className={styles["factRow"]}>
            <dt>Execution venues</dt>
            <dd>
              {spotCount} Solana spot sources (aggregators, direct on-chain AMMs, and RFQ makers)
              and {perpsCount} perpetual futures venues. Rankings are never sold or boosted.
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Market data</dt>
            <dd>
              Spot references, screener pools, and historical candles come from CoinGecko and
              GeckoTerminal (memory-cached &le; 24h, never stored to disk). Live rent, balances, and
              simulations come from Solana RPC.
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Offer ranking</dt>
            <dd>
              Net output first whenever fees can be priced with a fresh CoinGecko price (&le;{" "}
              {MAX_AGE_MS.shopGate / 1000}s old). If a fee cannot be priced, the book switches to
              gross ranking and labels it explicitly. All amounts use exact integer raw units.
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Fill Report scoring</dt>
            <dd>
              Priced against 1s candles (&le; {MAX_AGE_MS.report1s / 1000}s), then 1m candles (&le;{" "}
              {MAX_AGE_MS.report1m / 1000}s), then prior trades (&le;{" "}
              {MAX_AGE_MS.reportTrade / 1000}s) after a {INDEX_LAG_MS / 1000}s finality lag. Band
              floors: {bpsWhole(BAND_FLOOR_CENTI_BPS.candles)} ({MIN_FLAT_POINTS}+ points) or{" "}
              {bpsWhole(BAND_FLOOR_CENTI_BPS.prior_trade)} for prior trades.
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Fail-closed guards</dt>
            <dd>
              Rows stay unscored (with reason) if pool reserve &lt;{" "}
              {usdWhole(MIN_REFERENCE_RESERVE_USD)}, band &gt; {pctWhole(MAX_BAND_CENTI_BPS)}, sell
              value &lt; {usdWhole(DUST_USD)}, or gap exceeds max({IMPLAUSIBLE_BAND_FACTOR} &times;
              band, {pctWhole(IMPLAUSIBLE_FLOOR_CENTI_BPS)}).
            </dd>
          </div>
        </dl>
      </section>

      <section className={styles["section"]} aria-labelledby="faq">
        <h2 id="faq">FAQ &amp; troubleshooting</h2>
        <div className={styles["faq"]}>
          <Faq q="How do I sign in and fund my wallet?">
            <p>
              Sign in with Email, Google, or Apple to receive a self-custodial Solana wallet
              protected by Privy. Deposit SOL or SPL tokens from any exchange or wallet, and export
              your private key anytime from your account menu.
            </p>
          </Faq>
          <Faq q="Does Pennysia ever hold my funds or private keys?">
            <p>
              Never. Your wallet keys stay under your control, every order signs one exact simulated
              transaction, and there are no standing token approvals or custodial balances.
            </p>
          </Faq>
          <Faq q="Why did my quote expire or transaction revert?">
            <p>
              Quotes expire quickly so you never sign stale prices. If the market moves below your
              signed minimum output before landing, the on-chain guard reverts the swap and your
              input tokens stay in your wallet.
            </p>
          </Faq>
          <Faq q="Why are some rows unscored in Fill Report?">
            <p>
              Pennysia fails closed instead of guessing. Low-liquidity pools, wide candle bands,
              dust swaps, or missing fresh candles show the exact reason rather than a fabricated
              score.
            </p>
          </Faq>
          <Faq q="How do I verify a swap myself?">
            <p>
              Every order links to Solscan via its public signature. Never share your private key or
              recovery phrase—only a public signature or wallet address is needed to verify on-chain
              settlement.
            </p>
          </Faq>
        </div>

        <dl className={styles["facts"]}>
          <div className={styles["factRow"]}>
            <dt>Offer expired</dt>
            <dd>Nothing was signed or sent—review the refreshed quote and confirm again.</dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Rejected in simulation</dt>
            <dd>
              The route failed pre-sign safety or RPC simulation; pick another venue or retry.
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Pending confirmation</dt>
            <dd>
              Check the order page or Solscan before resubmitting; Solana blockhashes expire in ~1–2
              minutes.
            </dd>
          </div>
        </dl>
      </section>

      <p className={styles["linksRow"]}>
        <Link href="/providers">Providers &amp; Status</Link> · <Link href="/terms">Terms</Link> ·{" "}
        <Link href="/privacy">Privacy</Link>
      </p>
    </article>
  );
}
