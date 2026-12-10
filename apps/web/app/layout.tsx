import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { AppHeader } from "../components/shell/AppHeader";
import { Nav } from "../components/shell/Nav";
import { SiteFooter } from "../components/shell/SiteFooter";
import { ApiProvider } from "../lib/api/ApiProvider";
import "../styles/tokens.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Universal Prime Broker",
  description: "Best-price Solana swaps and an honest receipt for every fill.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request, so Next can put this request's CSP nonce on its scripts.
  await connection();
  return (
    <html lang="en">
      <body>
        <ApiProvider>
          <AppHeader nav={<Nav />} />
          {children}
          <SiteFooter />
        </ApiProvider>
      </body>
    </html>
  );
}
