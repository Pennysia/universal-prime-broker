import type { Metadata } from "next";
import Link from "next/link";
import styles from "../terms/legal.module.css";

export const metadata: Metadata = {
  title: "Privacy Notice — Universal Prime Broker",
  description:
    "How Universal Prime Broker handles wallet addresses, browser storage, server logs, and third-party RPC, swap, and market-data requests.",
};

export default function PrivacyPage() {
  return (
    <main>
      <article className={styles["article"]}>
        <header className={styles["header"]}>
          <h1>Privacy Notice</h1>
          <p className={styles["lead"]}>
            Universal Prime Broker requires no accounts and sets no tracking cookies. This notice
            explains what data moves through your browser, our API server, and third-party
            infrastructure when you request quotes, sign swaps, or run a fill-quality report.
          </p>
          <p className={styles["meta"]}>Last updated: December 11, 2026</p>
        </header>

        <aside className={styles["notice"]} aria-label="Privacy summary">
          <p>
            We never ask for or receive your private keys or seed phrases, we do not run user
            accounts, and we do not set analytics or advertising cookies.
          </p>
        </aside>

        <section className={styles["section"]}>
          <h2>1. No accounts or tracking cookies</h2>
          <p>
            You do not create an account or provide an email address, name, or password to use this
            interface. We do not set first-party or third-party tracking, advertising, or cross-site
            cookies.
          </p>
        </section>

        <section className={styles["section"]}>
          <h2>2. Browser local storage</h2>
          <p>
            The web application uses browser <code>localStorage</code> solely to remember the name
            of your last connected wallet adapter so the interface can offer to reconnect it on your
            next visit. Clearing your browser site data removes this preference. No private keys,
            balances, or swap history are stored in browser storage.
          </p>
        </section>

        <section className={styles["section"]}>
          <h2>3. Data sent to third-party services</h2>
          <p>
            To quote, simulate, broadcast, and audit Solana swaps, our API server forwards specific
            request parameters to independent external services, each governed by its own privacy
            policy:
          </p>
          <ul className={styles["list"]}>
            <li>
              <strong>Solana RPC and transaction senders:</strong> Your public wallet address, token
              account lookups, unsigned transactions for simulation, signed transactions you submit,
              and transaction-history queries (for fill-quality reports) are sent to configured
              Solana RPC and transaction-landing endpoints.
            </li>
            <li>
              <strong>Swap aggregators and liquidity providers:</strong> Token mints, swap amounts,
              slippage limits, and your public wallet address (when connected for quoting or when
              building an order) are sent to enabled third-party swap aggregators and market makers.
            </li>
            <li>
              <strong>CoinGecko and GeckoTerminal:</strong> Token mint addresses, pool identifiers,
              and swap timestamps are queried against the CoinGecko API and GeckoTerminal to compute
              reference prices and fill-quality benchmarks. Responses are cached in server memory
              only, evicted within 24 hours, and never written to disk.
            </li>
          </ul>
        </section>

        <section className={styles["section"]}>
          <h2>4. API server logs and operational data</h2>
          <p>
            Our API server processes network request metadata—including client IP address, route
            template, HTTP status, timing, and edge country headers supplied by a trusted reverse
            proxy—to enforce rate limits, prevent abuse, and apply configured jurisdiction
            restrictions. Active order tickets, simulation state, and report jobs are held in
            volatile server memory and discarded on restart.
          </p>
        </section>

        <section className={styles["section"]}>
          <h2>5. Public blockchain data</h2>
          <p>
            Transactions you sign and submit to Solana mainnet, together with your public wallet
            address, token balances, and swap amounts, are recorded permanently on a public
            blockchain ledger. Universal Prime Broker cannot alter, redact, or delete on-chain
            records.
          </p>
        </section>

        <section className={styles["section"]}>
          <h2>6. Jurisdiction notice</h2>
          <p>
            Depending on where an instance of this software is hosted and which liquidity providers
            are enabled, requests may be processed across multiple jurisdictions or restricted from
            blocked regions in accordance with applicable sanctions and provider eligibility rules.
          </p>
        </section>

        <nav className={styles["links"]} aria-label="Related legal and app links">
          <Link href="/terms">Terms of Use</Link>
          <Link href="/">Back to Trade</Link>
          <Link href="/explore">Explore Tokens</Link>
        </nav>
      </article>
    </main>
  );
}
