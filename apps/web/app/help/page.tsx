import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import styles from "../../components/info/info.module.css";

export const metadata: Metadata = {
  title: "Help & FAQ · Pennysia",
  description:
    "Common questions, transaction troubleshooting, and safety guarantees for Pennysia Universal Prime Broker.",
};

function Faq({ q, children }: { q: string; children: ReactNode }) {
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

export default function HelpPage() {
  return (
    <main id="main" tabIndex={-1}>
      <article className={styles["prose"]}>
        <header className={styles["header"]}>
          <h1>Help &amp; FAQ</h1>
          <p className={styles["lede"]}>
            Answers to common questions, what each swap error means for your wallet, and how to
            verify transactions on-chain.
          </p>
        </header>

        <section className={styles["section"]} aria-labelledby="faq">
          <h2 id="faq">Common questions</h2>
          <div className={styles["faq"]}>
            <Faq q="What is Pennysia Universal Prime Broker?">
              <p>
                A non-custodial Solana best-price spot swap router and execution-quality auditor. On
                Trade, up to 11 liquidity providers compete for your swap, ranked by net output to
                your wallet. On Fill Report, you can audit any wallet&apos;s past swaps against
                CoinGecko and GeckoTerminal market data.
              </p>
            </Faq>
            <Faq q="Does Pennysia charge a fee?">
              <p>
                <strong>No. Pennysia adds 0% fee.</strong> Each provider&apos;s pool or protocol fee
                is already included inside its quoted output, and Solana network fees and any
                refundable token-account rent are broken out transparently before you sign.
              </p>
            </Faq>
            <Faq q='What does "Minimum" mean on an offer?'>
              <p>
                It is the lowest output amount the transaction is allowed to deliver based on your
                slippage setting. Pennysia checks it before signing, simulates it on Solana RPC, and
                enforces it on-chain: if less would arrive, the swap reverts and your sell tokens
                remain in your wallet.
              </p>
            </Faq>
            <Faq q="Does Pennysia ever hold my funds or private keys?">
              <p>
                Never. Your wallet stays in your browser extension and is only asked to sign one
                exact transaction at a time. There are no standing delegate approvals and no
                custodial balances.
              </p>
            </Faq>
            <Faq q="Why are some rows unscored in Fill Report?">
              <p>
                Pennysia fails closed rather than guessing. If a pool had too little liquidity, the
                candle window was wider than our cap, the swap was dust, or no fresh candle was
                available, the row displays the exact reason instead of a fabricated number.
              </p>
            </Faq>
            <Faq q="Which wallets are supported?">
              <p>
                Any Solana Wallet Standard browser wallet that supports{" "}
                <code>solana:signTransaction</code>, including Phantom, Solflare, and Backpack.
              </p>
            </Faq>
          </div>
        </section>

        <section className={styles["section"]} aria-labelledby="trouble">
          <h2 id="trouble">If an order fails or looks unexpected</h2>
          <dl className={styles["facts"]}>
            <div className={styles["factRow"]}>
              <dt>Offer expired or price moved</dt>
              <dd>
                Quotes expire quickly so you never sign stale prices. Nothing was sent — review the
                refreshed offer and try again.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Cancelled in wallet</dt>
              <dd>Nothing was signed or broadcast, and no network fee was spent.</dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Rejected by safety checks or simulation</dt>
              <dd>
                Every transaction is inspected and simulated before your wallet opens. If a provider
                returns an invalid route or simulation fails, nothing is sent.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Transaction failed on-chain</dt>
              <dd>
                For example, if the market moved below your signed minimum before landing. Your
                tokens remain in your wallet; only the Solana base/priority fee was spent.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Confirmation still pending</dt>
              <dd>
                Open the order link or check your wallet on Solscan before placing a second swap.
                Solana blockhashes expire after roughly 1–2 minutes.
              </dd>
            </div>
          </dl>
        </section>

        <section className={styles["section"]} aria-labelledby="verify">
          <h2 id="verify">Check a transaction yourself</h2>
          <p className={styles["warnBox"]}>
            Never share your private key or recovery phrase with anyone. Only a public transaction
            signature or wallet address is ever needed to inspect a swap on Solscan.
          </p>
        </section>

        <p className={styles["linksRow"]}>
          <Link href="/how-it-works">How it works</Link> ·{" "}
          <Link href="/methodology">Methodology</Link> · <Link href="/status">Data status</Link> ·{" "}
          <Link href="/terms">Terms</Link> · <Link href="/privacy">Privacy</Link>
        </p>
      </article>
    </main>
  );
}
