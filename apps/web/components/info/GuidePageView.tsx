import Link from "next/link";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { PERPS_VENUE_META } from "../../lib/providers/perps-meta";
import { cx } from "../../lib/ui/cx";
import styles from "./GuidePage.module.css";
import { GuideReferenceSections } from "./GuideSections";

const RAIL_SECTIONS = [
  { id: "overview", num: "01", label: "Execution" },
  { id: "safety", num: "02", label: "Safety" },
  { id: "fees", num: "03", label: "Fees" },
  { id: "methodology", num: "04", label: "Methodology" },
  { id: "faq", num: "05", label: "FAQ" },
  { id: "trouble", num: "06", label: "Troubleshooting" },
] as const;

const SAFETY_GUARDS = [
  {
    idx: "a.",
    title: "On-chain minimum floor",
    body: "Every spot swap asserts your slippage minimum on-chain. If less would arrive before landing, the transaction reverts and your input tokens stay untouched.",
  },
  {
    idx: "b.",
    title: "Exact server message bytes",
    body: "Submission accepts only a signature over the exact simulated message bytes stored by our server—wallets sign, never broadcast altered routes.",
  },
  {
    idx: "c.",
    title: "Zero standing approvals",
    body: "No transaction may add a token delegate, raise delegated amounts, reassign an owner, or grant close authority to anyone except your wallet.",
  },
  {
    idx: "d.",
    title: "Self-custodial & fail closed",
    body: "Sign in with Email, Google, or Apple for a Privy-protected Solana wallet you can export anytime. Missing fees or stale prices stay explicit—never guessed.",
  },
] as const;

const FEE_ROWS = [
  {
    name: "Pennysia platform fee",
    rate: "0%",
    zero: true,
    note: "0% Pennysia fee — zero markup on spot swaps and perps orders.",
  },
  {
    name: "Provider / protocol fee",
    rate: "≤ 1.00%",
    zero: false,
    note: "Hard-capped at 1%, already deducted inside quoted output and disclosed per offer.",
  },
  {
    name: "Solana network & priority",
    rate: "Live RPC",
    zero: false,
    note: "Paid in SOL to validators and itemized before signing so quotes rank net of gas.",
  },
  {
    name: "First-time token account",
    rate: "~0.002 SOL",
    zero: false,
    note: "Refundable Solana rent-exempt deposit when receiving a new SPL mint.",
  },
] as const;

/** Editorial Guide & FAQ with sticky section rail, hairline spec sheets, and zero card clutter. */
export function GuidePageView() {
  const spotCount = PROVIDER_PROFILES.length;
  const perpsCount = PERPS_VENUE_META.length;

  return (
    <div className={styles["shell"]}>
      <aside className={styles["rail"]} aria-label="On this page">
        <p className={styles["railLabel"]}>Contents</p>
        <nav className={styles["railNav"]}>
          {RAIL_SECTIONS.map((sec) => (
            <a key={sec.id} href={`#${sec.id}`} className={styles["railLink"]}>
              <span className={styles["railNum"]}>{sec.num}</span>
              <span>{sec.label}</span>
            </a>
          ))}
        </nav>
        <div className={styles["railFoot"]}>
          <Link href="/providers">Providers &amp; Status &rarr;</Link>
          <Link href="/terms">Terms of Use</Link>
          <Link href="/privacy">Privacy Notice</Link>
        </div>
      </aside>

      <article className={styles["body"]}>
        <header className={styles["hero"]}>
          <p className={styles["eyebrow"]}>Pennysia &middot; Guide &amp; FAQ</p>
          <h1 className={styles["heroTitle"]}>How Pennysia executes.</h1>
          <p className={styles["heroLede"]}>
            Non-custodial Solana routing across {spotCount} spot sources and {perpsCount} perpetual
            venues&mdash;with zero platform markup and on-chain minimum enforcement.
          </p>
          <dl className={styles["metrics"]}>
            <div className={styles["metric"]}>
              <dd className={cx(styles["metricVal"], styles["metricPos"])}>0%</dd>
              <dt className={styles["metricKey"]}>Pennysia fee</dt>
            </div>
            <div className={styles["metric"]}>
              <dd className={styles["metricVal"]}>
                {spotCount} + {perpsCount}
              </dd>
              <dt className={styles["metricKey"]}>Spot &amp; perps venues</dt>
            </div>
            <div className={styles["metric"]}>
              <dd className={styles["metricVal"]}>&le;1%</dd>
              <dt className={styles["metricKey"]}>Provider fee cap</dt>
            </div>
            <div className={styles["metric"]}>
              <dd className={styles["metricVal"]}>100%</dd>
              <dt className={styles["metricKey"]}>On-chain min guard</dt>
            </div>
          </dl>
        </header>

        <section id="overview" className={styles["section"]} aria-labelledby="h-overview">
          <div className={styles["secHead"]}>
            <span className={styles["secTag"]}>01 / Execution</span>
            <h2 id="h-overview" className={styles["secTitle"]}>
              From quote to on-chain fill
            </h2>
          </div>
          <ol className={styles["timeline"]}>
            <li className={styles["timelineRow"]}>
              <span className={styles["timelineIdx"]}>01</span>
              <div className={styles["timelineBody"]}>
                <h3>Live multi-venue quoting</h3>
                <p>
                  Aggregators, direct on-chain AMMs, RFQ makers, and perpetual venues quote
                  concurrently. Spot offers rank strictly by net output reaching your wallet after
                  network and protocol fees.
                </p>
              </div>
            </li>
            <li className={styles["timelineRow"]}>
              <span className={styles["timelineIdx"]}>02</span>
              <div className={styles["timelineBody"]}>
                <h3>Pre-sign simulation &amp; exact bytes</h3>
                <p>
                  Our server builds the transaction, verifies every instruction against an
                  allowlist, appends an on-chain minimum-output guard, and simulates via RPC. You
                  review exact simulated output before signing.
                </p>
              </div>
            </li>
            <li className={styles["timelineRow"]}>
              <span className={styles["timelineIdx"]}>03</span>
              <div className={styles["timelineBody"]}>
                <h3>Independent fill audit</h3>
                <p>
                  Open <Link href="/report">Fill Report</Link> for any Solana wallet to benchmark
                  settled swaps against CoinGecko and GeckoTerminal candles with explicit
                  uncertainty bands.
                </p>
              </div>
            </li>
          </ol>
        </section>

        <section id="safety" className={styles["section"]} aria-labelledby="h-safety">
          <div className={styles["secHead"]}>
            <span className={styles["secTag"]}>02 / Safety</span>
            <h2 id="h-safety" className={styles["secTitle"]}>
              Guards enforced on every order
            </h2>
          </div>
          <div className={styles["specGrid"]}>
            {SAFETY_GUARDS.map((item) => (
              <div key={item.idx} className={styles["specItem"]}>
                <div className={styles["specHead"]}>
                  <span className={styles["specIndex"]}>{item.idx}</span>
                  <h3>{item.title}</h3>
                </div>
                <p>{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="fees" className={styles["section"]} aria-labelledby="h-fees">
          <div className={styles["secHead"]}>
            <span className={styles["secTag"]}>03 / Fees</span>
            <h2 id="h-fees" className={styles["secTitle"]}>
              What a trade actually costs
            </h2>
          </div>
          <table className={styles["feeTable"]}>
            <thead>
              <tr>
                <th scope="col">Component</th>
                <th scope="col">Rate</th>
                <th scope="col">Recipient &amp; handling</th>
              </tr>
            </thead>
            <tbody>
              {FEE_ROWS.map((row) => (
                <tr key={row.name}>
                  <td className={styles["feeName"]}>{row.name}</td>
                  <td className={cx(styles["feeRate"], row.zero && styles["feeZero"])}>
                    {row.rate}
                  </td>
                  <td className={styles["feeNote"]}>{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <GuideReferenceSections spotCount={spotCount} perpsCount={perpsCount} />
      </article>
    </div>
  );
}
