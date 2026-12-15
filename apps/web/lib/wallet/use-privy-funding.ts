"use client";

/**
 * Privy funding hook wrapping `useAddFunds`, `usePrivyClient_experimental` (provider quotes &
 * external checkout URLs), `useFundWalletWithBankDeposit` (Bridge), and `useLinkAccount`
 * (links an email before Bridge for Google/Apple sign-ins so Privy's bank screen never crashes).
 */
import {
  type FiatOnrampProviderHint,
  useAddFunds,
  useFundWalletWithBankDeposit,
  useLinkAccount,
  usePrivyClient_experimental,
} from "@privy-io/react-auth";
import { useCallback, useMemo, useRef } from "react";
import {
  bridgeProvider,
  CAIP2_SOLANA_MAINNET,
  type CashCheckout,
  type CashProvider,
  cashProvidersFromQuotes,
  classifyCardResult,
  classifyFundingError,
  DEFAULT_QUOTE_AMOUNT_USD,
  type FundingOutcome,
  type PrivyFundingConfig,
  type ProviderQuote,
  pickQuoteForProvider,
  SOLANA_USDC_MINT,
  verifyCheckoutDestination,
  verifyCheckoutUrl,
  type WalletFunding,
} from "./privy-funding";

const PROVIDER_QUOTES_ROUTE: {
  path: string;
  method: string;
  body?: {
    source: { asset: string; amount: string };
    destination: { asset: string; chain: string; address: string };
    environment: "sandbox" | "production";
  };
  response?: { quotes?: readonly ProviderQuote[] };
} = { path: "/api/v1/onramp/fiat/provider_quotes", method: "PUT" };

const PROVIDER_SESSION_ROUTE: {
  path: string;
  method: string;
  body?: {
    source: { asset: string; amount: string };
    destination: { asset: string; chain: string; address: string };
    provider: string;
    sub_provider?: string;
    payment_method: string;
    redirect_url?: string;
  };
  response?: { type?: string; url?: string; session_id?: string };
} = { path: "/api/v1/onramp/fiat/provider_session_url", method: "POST" };

const DEFAULT_FUNDING_CONFIG: PrivyFundingConfig = {
  cardEnabled: true,
  bankEnabled: false,
  environment: "sandbox",
};

export function usePrivyFunding(
  walletAddress: string | null,
  userEmail: string | undefined,
  config: PrivyFundingConfig = DEFAULT_FUNDING_CONFIG,
): WalletFunding | null {
  const { cardEnabled, bankEnabled, environment } = config;
  const { addFunds } = useAddFunds();
  const privyClient = usePrivyClient_experimental();
  const { fund: bankDeposit } = useFundWalletWithBankDeposit();
  const emailWaiter = useRef<((outcome: FundingOutcome) => void) | null>(null);
  const { linkEmail } = useLinkAccount({
    onSuccess: ({ linkMethod }) => {
      if (linkMethod !== "email") return;
      emailWaiter.current?.("done");
      emailWaiter.current = null;
    },
    onError: (code) => {
      emailWaiter.current?.(String(code) === "exited_link_flow" ? "closed" : "failed");
      emailWaiter.current = null;
    },
  });

  const hasEmail = Boolean(userEmail);
  const latest = useRef({
    walletAddress,
    hasEmail,
    environment,
    addFunds,
    privyClient,
    bankDeposit,
    linkEmail,
  });
  latest.current = {
    walletAddress,
    hasEmail,
    environment,
    addFunds,
    privyClient,
    bankDeposit,
    linkEmail,
  };

  const buyWithCard = useCallback(async (provider?: string): Promise<FundingOutcome> => {
    const addr = latest.current.walletAddress;
    if (!addr) throw new Error("Sign in first.");
    try {
      const result = await latest.current.addFunds({
        destination: { address: addr, chain: CAIP2_SOLANA_MAINNET, asset: SOLANA_USDC_MINT },
        fiat: {
          source: { defaultAsset: "usd" },
          defaultAmount: DEFAULT_QUOTE_AMOUNT_USD,
          preferredPaymentMethod: "CREDIT_DEBIT_CARD",
          preferredProvider: (provider ?? "stripe") as FiatOnrampProviderHint,
          environment: latest.current.environment,
        },
      });
      return classifyCardResult(result);
    } catch (err) {
      return classifyFundingError(err);
    }
  }, []);

  const cashProviders = useCallback(async (): Promise<readonly CashProvider[]> => {
    const addr = latest.current.walletAddress;
    if (!addr) throw new Error("Sign in first.");
    const res = await latest.current.privyClient.fetchPrivyRoute(PROVIDER_QUOTES_ROUTE, {
      body: {
        source: { asset: "USD", amount: DEFAULT_QUOTE_AMOUNT_USD },
        destination: { asset: SOLANA_USDC_MINT, chain: CAIP2_SOLANA_MAINNET, address: addr },
        environment: latest.current.environment,
      },
    });
    return cashProvidersFromQuotes(res.quotes ?? []);
  }, []);

  const cashCheckout = useCallback(async (provider: string): Promise<CashCheckout> => {
    const addr = latest.current.walletAddress;
    if (!addr) throw new Error("Sign in first.");
    const source = { asset: "USD", amount: DEFAULT_QUOTE_AMOUNT_USD };
    const destination = { asset: SOLANA_USDC_MINT, chain: CAIP2_SOLANA_MAINNET, address: addr };
    try {
      const quotesRes = await latest.current.privyClient.fetchPrivyRoute(PROVIDER_QUOTES_ROUTE, {
        body: { source, destination, environment: latest.current.environment },
      });
      const quote = pickQuoteForProvider(quotesRes.quotes ?? [], provider);
      if (quote === null) return { ok: false, reason: "unavailable" };
      const session = await latest.current.privyClient.fetchPrivyRoute(PROVIDER_SESSION_ROUTE, {
        body: {
          source,
          destination,
          provider: quote.provider,
          ...(quote.sub_provider ? { sub_provider: quote.sub_provider } : {}),
          payment_method: quote.payment_method,
          redirect_url: window.location.origin,
        },
      });
      const url = verifyCheckoutUrl(session.url);
      if (url === null) return { ok: false, reason: "failed" };
      if (verifyCheckoutDestination(url, addr) === "no") {
        // biome-ignore lint/suspicious/noConsole: only diagnostic record of a refused checkout URL.
        console.warn(
          "[deposit] refused a checkout not to this wallet as USDC on Solana:",
          provider,
        );
        return { ok: false, reason: "failed" };
      }
      return { ok: true, url };
    } catch {
      return { ok: false, reason: "failed" };
    }
  }, []);

  const depositByBank = useCallback(async (): Promise<FundingOutcome> => {
    const addr = latest.current.walletAddress;
    if (!addr) throw new Error("Sign in first.");
    if (!latest.current.hasEmail) {
      const linked = await new Promise<FundingOutcome>((resolve) => {
        emailWaiter.current = resolve;
        latest.current.linkEmail();
      });
      if (linked !== "done") return linked;
    }
    try {
      await latest.current.bankDeposit({
        source: { assets: ["usd", "eur"], defaultAsset: "usd" },
        destination: { asset: "usdc", chain: CAIP2_SOLANA_MAINNET, address: addr },
        provider: bridgeProvider(latest.current.environment),
      });
      return "done";
    } catch (err) {
      return classifyFundingError(err);
    }
  }, []);

  return useMemo<WalletFunding | null>(() => {
    if (walletAddress === null || (!cardEnabled && !bankEnabled)) return null;
    return {
      environment,
      buyWithCard: cardEnabled ? buyWithCard : null,
      cashProviders: cardEnabled ? cashProviders : null,
      cashCheckout: cardEnabled ? cashCheckout : null,
      depositByBank: bankEnabled ? depositByBank : null,
    };
  }, [
    walletAddress,
    cardEnabled,
    bankEnabled,
    environment,
    buyWithCard,
    cashProviders,
    cashCheckout,
    depositByBank,
  ]);
}
