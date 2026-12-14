import type { Metadata } from "next";
import Link from "next/link";
import adminStyles from "../../components/admin/AdminConsole.module.css";
import { StatusView } from "../../components/info/StatusView";
import { cx } from "../../lib/ui/cx";

export const metadata: Metadata = {
  title: "Data status · Pennysia",
  description:
    "Live status of Pennysia's CoinGecko plan, Solana RPC capabilities, and all liquidity providers.",
};

export default function StatusPage() {
  return (
    <main id="main" tabIndex={-1}>
      <StatusView />
      <section
        className={adminStyles["statusAdminCard"]}
        aria-labelledby="operator-console-heading"
      >
        <div className={adminStyles["statusAdminCopy"]}>
          <h2 id="operator-console-heading">Operator Admin Console</h2>
          <p>
            Protected runtime controls for pausing venues, adjusting fee and risk caps, inspecting
            system configuration, and reviewing the operator audit log.
          </p>
        </div>
        <Link href="/admin" className={cx(adminStyles["btn"], adminStyles["btnPrimarySm"])}>
          Open Admin Console
        </Link>
      </section>
    </main>
  );
}
