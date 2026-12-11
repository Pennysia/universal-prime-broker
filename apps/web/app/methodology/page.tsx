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
import type { Metadata } from "next";
import Link from "next/link";
import styles from "../../components/info/info.module.css";

export const metadata: Metadata = {
  title: "Data & methodology · Pennysia",
  description:
    "Where every price, fee, and fill-quality score comes from on Pennysia, including fail-closed guards and uncertainty bands.",
};

const usdWhole = (e18: bigint) =>
  `$${(e18 / 10n ** 18n).toString().replace(/\B(?=(\d{3})+$)/g, ",")}`;
const bpsWhole = (centi: bigint) => `${(centi / 100n).toString()} bps`;
const pctWhole = (centi: bigint) => `${(centi / 10_000n).toString()}%`;

export default function MethodologyPage() {
  return (
    <main id="main" tabIndex={-1}>
      <article className={styles["prose"]}>
        <header className={styles["header"]}>
          <h1>Data &amp; methodology</h1>
          <p className={styles["lede"]}>
            Every number shown on Pennysia carries its source and observed age. When a price, fee,
            or market reference is missing or stale, it stays missing — nothing is synthesized.
          </p>
        </header>

        <section className={styles["section"]} aria-labelledby="m-sources">
          <h2 id="m-sources">Sources</h2>
          <dl className={styles["facts"]}>
            <div className={styles["factRow"]}>
              <dt>Swap providers</dt>
              <dd>
                Up to 11 liquidity sources (Jupiter, Raydium, Raptor, 0x, Titan, OKX DEX, DFlow,
                Bitget Wallet, Binance Wallet, Hashflow, and LiquidMesh) queried concurrently per
                quote.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>CoinGecko &amp; GeckoTerminal</dt>
              <dd>
                Spot reference prices on Trade, and historical pool candles and trades on Fill
                Report. Cached in memory only and evicted within 24 hours; never written to disk.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Solana RPC</dt>
              <dd>
                Confirmed wallet swap transactions, token decimals, live rent-exempt account
                deposits, priority fees, and pre-sign transaction simulation.
              </dd>
            </div>
          </dl>
        </section>

        <section className={styles["section"]} aria-labelledby="m-ranking">
          <h2 id="m-ranking">Offer ranking</h2>
          <dl className={styles["facts"]}>
            <div className={styles["factRow"]}>
              <dt>Net output first</dt>
              <dd>
                When every fee can be priced in the output token using a fresh CoinGecko price (at
                most {MAX_AGE_MS.shopGate / 1000} s old), offers are ranked by net output reaching
                your wallet.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Gross fallback</dt>
              <dd>
                If any fee cannot be priced, Pennysia never invents a zero fee: the book switches to
                gross ranking and labels the table explicitly as &ldquo;Ranked by gross&rdquo;.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Bigint arithmetic</dt>
              <dd>
                Every token amount, fee, and minimum output is computed in exact integer raw units
                end to end, converting to display strings only at the UI edge.
              </dd>
            </div>
          </dl>
        </section>

        <section className={styles["section"]} aria-labelledby="m-report">
          <h2 id="m-report">Fill-quality scoring &amp; guards</h2>
          <dl className={styles["facts"]}>
            <div className={styles["factRow"]}>
              <dt>Reference cascade</dt>
              <dd>
                On Analyst plans, fills are priced against 1-second GeckoTerminal candles first (max
                age {MAX_AGE_MS.report1s / 1000} s), then 1-minute candles (max age{" "}
                {MAX_AGE_MS.report1m / 1000} s), then prior pool trades (max age{" "}
                {MAX_AGE_MS.reportTrade / 1000} s). Keyless and Demo plans use minute candles then
                prior trades. Candles count only once final ({INDEX_LAG_MS / 1000} s index lag).
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Uncertainty band</dt>
              <dd>
                Every scored fill carries an uncertainty band bounded below by{" "}
                {bpsWhole(BAND_FLOOR_CENTI_BPS.candles)} for candles (at least {MIN_FLAT_POINTS}{" "}
                points for a flat window) and {bpsWhole(BAND_FLOOR_CENTI_BPS.prior_trade)} for a
                prior trade.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Four fail-closed guards</dt>
              <dd>
                A row is left unscored (with an explicit reason) if pool reserve is below{" "}
                {usdWhole(MIN_REFERENCE_RESERVE_USD)} or unknown, the market band exceeds{" "}
                {pctWhole(MAX_BAND_CENTI_BPS)}, sell value is dust under {usdWhole(DUST_USD)}, or
                the gap to market exceeds max({IMPLAUSIBLE_BAND_FACTOR} × band,{" "}
                {pctWhole(IMPLAUSIBLE_FLOOR_CENTI_BPS)}).
              </dd>
            </div>
          </dl>
        </section>

        <section className={styles["section"]} aria-labelledby="m-not">
          <h2 id="m-not">What we don&apos;t do</h2>
          <ul className={styles["steps"]}>
            <li>No paid rankings, boosts, or hidden spreads.</li>
            <li>No synthesized quotes, placeholder zeros, or undated prices.</li>
            <li>No custody of user funds or private keys.</li>
          </ul>
        </section>

        <p className={styles["linksRow"]}>
          <Link href="/status">Data status</Link> · <Link href="/how-it-works">How it works</Link> ·{" "}
          <Link href="/providers">Providers</Link> · <Link href="/report">Fill Report</Link>
        </p>
      </article>
    </main>
  );
}
