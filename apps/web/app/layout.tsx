import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { AppHeader } from "../components/shell/AppHeader";
import { Nav } from "../components/shell/Nav";
import { SiteFooter } from "../components/shell/SiteFooter";
import { ThemeToggle } from "../components/shell/ThemeToggle";
import { ApiProvider } from "../lib/api/ApiProvider";
import { parseTheme, THEME_COOKIE } from "../lib/ui/theme";
import "../styles/tokens.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pennysia · Universal Prime Broker",
  description: "Best-price Solana swaps and an honest receipt for every fill.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request, so Next puts this request's CSP nonce on its scripts.
  await connection();
  const jar = await cookies();
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme ?? undefined}>
      <body>
        <ApiProvider>
          <AppHeader nav={<Nav />} actions={<ThemeToggle />} />
          {children}
          <SiteFooter />
        </ApiProvider>
      </body>
    </html>
  );
}
