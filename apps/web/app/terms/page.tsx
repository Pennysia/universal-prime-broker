import type { Metadata } from "next";
import Link from "next/link";
import styles from "./legal.module.css";

export const metadata: Metadata = {
  title: "Terms of Use — Universal Prime Broker",
  description:
    "Terms of use, mainnet execution risk disclosures, data notices, and jurisdiction eligibility for Universal Prime Broker.",
};

export default function TermsPage() {
  return (
    <main>
      <article className={styles["article"]}>
        <header className={styles["header"]}>
          <h1>Terms of Use</h1>
          <p className={styles["lead"]}>
            Universal Prime Broker is non-custodial, sign-only interface software for comparing
            Solana spot swap quotes and reviewing fill-quality reports.
          </p>
          <p className={styles["meta"]}>Last updated: December 11, 2026</p>
        </header>

        <aside className={styles["notice"]} aria-label="Summary notice">
          <p>
            By connecting a wallet or using this software, you acknowledge that Solana mainnet
            transactions are irreversible, that you retain sole control and responsibility over your
            wallet and keys, and that nothing on this site is financial, investment, legal, or tax
            advice.
          </p>
        </aside>

        <section className={styles["section"]}>
          <h2>1. Non-custodial, sign-only software</h2>
          <p>
            Universal Prime Broker compares quotes from independent Solana swap providers, composes
            unsigned versioned transactions with on-chain input and output guards, simulates them,
            and submits transactions only after your wallet signs the exact transaction bytes.
          </p>
          <ul className={styles["list"]}>
            <li>
              <strong>No custody or key access:</strong> We never hold your tokens, private keys, or
              recovery phrases, and we cannot move funds without your wallet signature.
            </li>
            <li>
              <strong>No standing token approvals:</strong> Transactions composed by this software
              do not grant token delegates, change token account owners, or assign close authority
              to anyone other than your wallet.
            </li>
            <li>
              <strong>No fiduciary or advisory relationship:</strong> Quotes, rankings, and
              fill-quality reports are informational tools only and do not constitute brokerage,
              investment, legal, or tax advice.
            </li>
          </ul>
        </section>

        <section className={styles["section"]}>
          <h2>2. Mainnet execution and protocol risks</h2>
          <p>
            Spot swaps settle directly on Solana mainnet and cannot be reversed, cancelled, or
            refunded once confirmed. You assume all technical and market risks, including:
          </p>
          <ul className={styles["list"]}>
            <li>
              <strong>Market and slippage risk:</strong> Token prices move continuously; quotes can
              expire or execute at worse prices within your chosen slippage limit, or fail on-chain
              if price moves past your guard floor.
            </li>
            <li>
              <strong>MEV and network risk:</strong> Public mempool, validator ordering, congestion,
              or dropped blocks can cause sandwiching, delayed confirmation, failed transactions,
              and non-refundable network or priority fees.
            </li>
            <li>
              <strong>Smart-contract and router risk:</strong> Swaps execute through independent
              third-party DEX routers, AMMs, market makers, and token programs that may contain
              bugs, upgradeable code, transfer fees, or freeze authorities.
            </li>
            <li>
              <strong>Best-effort checks:</strong> Pre-submission policy verification and RPC
              simulation reduce risk but do not guarantee on-chain success or eliminate protocol
              risk.
            </li>
          </ul>
        </section>

        <section className={styles["section"]}>
          <h2>3. Market data and CoinGecko / GeckoTerminal notices</h2>
          <p>
            Reference prices, historical candles, and fill-quality benchmarks use market data
            provided by the CoinGecko API and GeckoTerminal. Market data is supplied on an
            &ldquo;as-is&rdquo; basis for comparison only, may be delayed, incomplete, or
            unavailable, and is not guaranteed accurate or suitable for any trading decision.
            Universal Prime Broker is independent software and is not affiliated with or endorsed by
            CoinGecko or GeckoTerminal.
          </p>
        </section>

        <section className={styles["section"]}>
          <h2>4. Third-party services</h2>
          <p>
            Swap execution relies on external Solana RPC nodes, transaction senders, wallet
            adapters, and third-party liquidity providers or aggregators. Each external service is
            governed by its own terms, fees, rate limits, and eligibility rules. We do not control
            and are not responsible for the availability, accuracy, or conduct of third-party
            services.
          </p>
        </section>

        <section className={styles["section"]}>
          <h2>5. Jurisdiction and eligibility</h2>
          <p>
            Access to this interface or to specific underlying liquidity providers may be restricted
            in certain countries, territories, or sanctioned jurisdictions, including regions
            subject to OFAC or equivalent sanctions and regions restricted by individual routing
            providers. You represent that your use complies with all laws applicable to you and that
            you will not bypass geographic or compliance restrictions.
          </p>
        </section>

        <section className={styles["section"]}>
          <h2>6. Disclaimer of warranties and liability</h2>
          <p>
            This software is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without
            warranties of any kind, express or implied. To the fullest extent permitted by law, the
            operators and contributors are not liable for any trading loss, lost profits, network
            fees, or indirect or consequential damages arising from your use of this software.
          </p>
        </section>

        <nav className={styles["links"]} aria-label="Related legal and app links">
          <Link href="/privacy">Privacy Notice</Link>
          <Link href="/">Back to Trade</Link>
          <Link href="/explore">Explore Tokens</Link>
        </nav>
      </article>
    </main>
  );
}
