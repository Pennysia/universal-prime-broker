import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { DepositProvider } from "../components/account/DepositProvider";
import { AppHeader } from "../components/shell/AppHeader";
import headerStyles from "../components/shell/AppHeader.module.css";
import { HapticFeedback } from "../components/shell/HapticFeedback";
import { HeaderMarketStats } from "../components/shell/HeaderMarketStats";
import { IntroButton } from "../components/shell/IntroButton";
import { LanguageButton } from "../components/shell/LanguageButton";
import { OpsBanner } from "../components/shell/OpsBanner";
import { PrimaryNav } from "../components/shell/PrimaryNav";
import { PublicChrome } from "../components/shell/PublicChrome";
import { ServiceWorkerRegister } from "../components/shell/ServiceWorkerRegister";
import { SiteFooter } from "../components/shell/SiteFooter";
import { SiteMenu } from "../components/shell/SiteMenu";
import { GlobalSearch } from "../components/shell/search/GlobalSearch";
import { ThemeToggle } from "../components/shell/ThemeToggle";
import { WatchlistButton } from "../components/shell/WatchlistButton";
import { WalletButton } from "../components/wallet/WalletButton";
import { ApiProvider } from "../lib/api/ApiProvider";
import { parseTheme, THEME_COOKIE } from "../lib/ui/theme";
import { privyAppId, privyFundingConfig } from "../lib/wallet/privy-config";
import { PrivyWalletProvider } from "../lib/wallet/privy-lazy";
import { WalletProvider } from "../lib/wallet/WalletProvider";
import "../styles/tokens.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pennysia · Universal Prime Broker",
  description: "Best-price Solana swaps and an honest receipt for every fill.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request, so Next puts this request's CSP nonce on its scripts.
  await connection();
  const [jar, reqHeaders] = await Promise.all([cookies(), headers()]);
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const appId = privyAppId();
  const fundingConfig = privyFundingConfig();
  const nonce = reqHeaders.get("x-nonce") ?? undefined;

  const content = (
    <PublicChrome
      header={
        <>
          <a href="#main" className={headerStyles["skip"]}>
            Skip to content
          </a>
          <AppHeader
            banner={<OpsBanner />}
            search={
              <>
                <GlobalSearch />
                <IntroButton />
              </>
            }
            actions={
              <>
                <span className={headerStyles["walletSlot"]}>
                  <WalletButton />
                </span>
                <span className={headerStyles["desktopOnly"]}>
                  <WatchlistButton />
                  <LanguageButton />
                  <ThemeToggle />
                </span>
                <span className={headerStyles["mobileMenuOnly"]}>
                  <SiteMenu />
                </span>
              </>
            }
          />
        </>
      }
      stats={<HeaderMarketStats />}
      sidebar={<PrimaryNav variant="sidebar" />}
      footer={
        <>
          <ServiceWorkerRegister />
          <HapticFeedback />
          <SiteFooter />
          <PrimaryNav variant="bottom" />
        </>
      }
    >
      {children}
    </PublicChrome>
  );

  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      data-theme={theme ?? undefined}
    >
      <body>
        <ApiProvider>
          {appId !== null ? (
            <PrivyWalletProvider appId={appId} nonce={nonce} fundingConfig={fundingConfig}>
              <DepositProvider>{content}</DepositProvider>
            </PrivyWalletProvider>
          ) : (
            <WalletProvider>
              <DepositProvider>{content}</DepositProvider>
            </WalletProvider>
          )}
        </ApiProvider>
      </body>
    </html>
  );
}
