import type { Metadata } from "next";
import Link from "next/link";
import { ReportLandingExtras } from "../../components/report/ReportLandingExtras";
import styles from "../../components/report/ReportScreen.module.css";
import { ReportStart } from "../../components/report/ReportStart";

export const metadata: Metadata = {
  title: "Fill-Quality Audit · Pennysia",
  description:
    "Audit any Solana wallet's past swaps for hidden slippage, MEV outliers, venue-by-venue leakage, and itemized fees with CSV export.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Starts a report; ?wallet= prefills the form (a connected wallet links here with it). */
export default async function ReportPage({ searchParams }: { searchParams: SearchParams }) {
  const wallet = (await searchParams)["wallet"];
  const initial = typeof wallet === "string" ? wallet.trim().slice(0, 64) : "";
  return (
    <main id="main" tabIndex={-1}>
      <header className={styles["pageHeader"]}>
        <nav className={styles["crumbs"]} aria-label="Breadcrumb">
          <Link href="/">Store</Link>
          <span aria-hidden="true">/</span>
          <span className={styles["crumbCurrent"]} aria-current="page">
            Fill Report
          </span>
        </nav>
        <h1>Fill-quality audit</h1>
        <p className={styles["lede"]}>
          See how much hidden slippage, routing spread, and MEV cost any Solana wallet across DEXs,
          with per-venue scorecards, verifiable candle evidence, and CSV export.
        </p>
      </header>
      <ReportStart initial={initial} />
      <ReportLandingExtras />
    </main>
  );
}
