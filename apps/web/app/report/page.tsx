import type { Metadata } from "next";
import Link from "next/link";
import styles from "../../components/report/ReportScreen.module.css";
import { ReportStart } from "../../components/report/ReportStart";

export const metadata: Metadata = {
  title: "Fill Report · Pennysia",
  description:
    "Audit any Solana wallet's past swaps against historical market prices, reference bands, and itemized network fees.",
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
        <h1>Fill-quality report</h1>
        <p className={styles["lede"]}>
          Audit any Solana wallet&apos;s recent swaps against historical market prices, reference
          bands, and itemized network fees.
        </p>
      </header>
      <ReportStart initial={initial} />
    </main>
  );
}
