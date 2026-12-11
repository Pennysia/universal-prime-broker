import type { Metadata } from "next";
import Link from "next/link";
import styles from "../../components/info/info.module.css";

export const metadata: Metadata = {
  title: "How it works · Pennysia",
  description:
    "How Pennysia compares offers across Solana providers, enforces your minimum output on-chain, and audits historical fills.",
};

export default function HowItWorksPage() {
  return (
    <main id="main" tabIndex={-1}>
      <article className={styles["prose"]}>
        <header className={styles["header"]}>
          <h1>How it works</h1>
          <p className={styles["lede"]}>
            Pennysia compares live Solana swap quotes across up to 11 providers, enforces your
            minimum output on-chain, and audits past fills against market data.
          </p>
        </header>

        <section className={styles["section"]} aria-labelledby="hiw-trade">
          <h2 id="hiw-trade">Swapping, step by step</h2>
          <ol className={styles["steps"]}>
            <li>
              <strong>Pick a reviewed pair and amount.</strong> Choose from Pennysia&apos;s verified
              Solana token list and enter the sell amount and slippage tolerance.
            </li>
            <li>
              <strong>Compare net offers side by side.</strong> Enabled aggregators, AMMs, and RFQ
              market makers quote simultaneously. Offers are ranked by what actually reaches your
              wallet after estimated network fees, priority fees, tips, and any new token-account
              rent. Providers cannot pay to rank higher.
            </li>
            <li>
              <strong>Sign once; Pennysia sends exact bytes.</strong> Before you sign, the server
              composes the transaction, checks every instruction against an allowlist, appends an
              on-chain minimum-output guard, and simulates it. Your wallet only signs; the server
              accepts only a signature over those exact stored message bytes.
            </li>
          </ol>
        </section>

        <section className={styles["section"]} aria-labelledby="safety">
          <h2 id="safety">Safety</h2>
          <ul className={styles["steps"]}>
            <li>
              <strong>On-chain minimum enforced.</strong> Every swap checks your minimum output
              before signing, before submission, and on-chain via a guard assertion. If less would
              arrive, the transaction reverts and your tokens stay in your wallet.
            </li>
            <li>
              <strong>Single swap instruction per provider.</strong> Each provider returns only its
              swap instruction; Pennysia writes all outer compute, token-account, and guard
              instructions and rejects unknown programs, foreign signers, or sponsors.
            </li>
            <li>
              <strong>No standing token approvals.</strong> No transaction may add a delegate, raise
              delegated amounts, change an owner, or assign close authority to anyone but your
              wallet.
            </li>
            <li>
              <strong>Fail closed on missing data.</strong> Missing fees, stale market prices, or
              failing simulations are surfaced as explicit errors or unknowns — never guessed.
            </li>
          </ul>
        </section>

        <section className={styles["section"]} aria-labelledby="fees">
          <h2 id="fees">Fees</h2>
          <ul className={styles["steps"]}>
            <li>
              <strong>0% Pennysia fee.</strong> Pennysia adds no platform markup. Pool and protocol
              fees are already reflected inside each provider&apos;s quoted output.
            </li>
            <li>
              <strong>Solana network &amp; priority fees.</strong> Paid in SOL by your wallet and
              shown explicitly in the offer breakdown so offers are ranked net of fees.
            </li>
            <li>
              <strong>First-time token account deposit.</strong> If you do not yet hold the output
              token, Solana reserves a refundable rent-exempt deposit (read live from RPC, roughly
              0.002 SOL) for the new associated token account.
            </li>
          </ul>
        </section>

        <section className={styles["section"]} aria-labelledby="report">
          <h2 id="report">Fill-quality report</h2>
          <p>
            Enter any Solana wallet address on the <Link href="/report">Fill Report</Link> page to
            audit its recent swaps. Pennysia reads confirmed swap transactions from Solana RPC and
            compares each fill against CoinGecko and GeckoTerminal market candles around the exact
            block timestamp, showing execution cost in basis points and dollars alongside an
            explicit uncertainty band.
          </p>
        </section>

        <p className={styles["linksRow"]}>
          <Link href="/providers">Providers</Link> ·{" "}
          <Link href="/methodology">Data &amp; methodology</Link> ·{" "}
          <Link href="/status">Data status</Link> · <Link href="/help">Help &amp; FAQ</Link>
        </p>
      </article>
    </main>
  );
}
