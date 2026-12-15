import { describe, expect, it } from "vitest";
import { bankDepositOn, cardTopUpOn, cashFundingOn, fundingEnvironment } from "./privy-config";
import {
  bridgeProvider,
  cashProvidersFromQuotes,
  classifyCardResult,
  classifyFundingError,
  pickQuoteForProvider,
  verifyCheckoutDestination,
  verifyCheckoutUrl,
} from "./privy-funding";

const APP_ID = "clprivytest12345";
const WALLET = "So11111111111111111111111111111111111111112";

function makeJwt(payload: unknown): string {
  const b64 = btoa(JSON.stringify(payload))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `eyJhbGciOiJub25lIn0.${b64}.sig`;
}

describe("privy-funding config and verifiers", () => {
  it("evaluates card/bank feature flags and fails safe to sandbox environment", () => {
    expect(cardTopUpOn({ NEXT_PUBLIC_PRIVY_APP_ID: undefined })).toBe(false);
    expect(cardTopUpOn({ NEXT_PUBLIC_PRIVY_APP_ID: APP_ID })).toBe(true);
    expect(cardTopUpOn({ NEXT_PUBLIC_PRIVY_APP_ID: APP_ID, NEXT_PUBLIC_CARD_TOPUP: "off" })).toBe(
      false,
    );

    expect(bankDepositOn({ NEXT_PUBLIC_PRIVY_APP_ID: APP_ID })).toBe(false);
    expect(
      bankDepositOn({ NEXT_PUBLIC_PRIVY_APP_ID: APP_ID, NEXT_PUBLIC_BANK_DEPOSIT: "on" }),
    ).toBe(true);

    expect(fundingEnvironment({})).toBe("sandbox");
    expect(fundingEnvironment({ NEXT_PUBLIC_FUNDING_ENV: "staging" })).toBe("sandbox");
    expect(fundingEnvironment({ NEXT_PUBLIC_FUNDING_ENV: "production" })).toBe("production");
    expect(bridgeProvider("sandbox")).toBe("bridge-sandbox");
    expect(bridgeProvider("production")).toBe("bridge");
    expect(cashFundingOn({ NEXT_PUBLIC_PRIVY_APP_ID: APP_ID })).toBe(true);
    expect(cashFundingOn({})).toBe(false);
  });

  it("normalizes Privy quotes (Stripe first with STRIPE_LINK, MoonPay last) and selects card quotes", () => {
    const quotes = [
      { provider: "moonpay-sandbox", sub_provider: "MOONPAY", payment_method: "credit_debit_card" },
      { provider: "meld", sub_provider: "MERCURYO", payment_method: "CREDIT_DEBIT_CARD" },
      { provider: "stripe", payment_method: "STRIPE_LINK" },
      { provider: "meld", sub_provider: "BANXA", payment_method: "BANK_TRANSFER" },
    ];
    const providers = cashProvidersFromQuotes(quotes);
    expect(providers).toEqual([
      {
        id: "stripe",
        name: "Stripe",
        methods: ["card", "apple-pay", "google-pay"],
        inWindow: true,
      },
      { id: "mercuryo", name: "Mercuryo", methods: ["card"], inWindow: false },
      { id: "moonpay", name: "MoonPay", methods: ["card"], inWindow: false },
    ]);
    expect(pickQuoteForProvider(quotes, "moonpay")?.provider).toBe("moonpay-sandbox");
    expect(pickQuoteForProvider(quotes, "mercuryo")?.sub_provider).toBe("MERCURYO");
    expect(pickQuoteForProvider(quotes, "missing")).toBeNull();
  });

  it("enforces checkout HTTPS domain allowlist and Solana USDC destination lock (including Topper JWT)", () => {
    expect(verifyCheckoutUrl(`https://buy.moonpay.com/v2/buy?walletAddress=${WALLET}`)).toBe(
      `https://buy.moonpay.com/v2/buy?walletAddress=${WALLET}`,
    );
    expect(verifyCheckoutUrl("http://buy.moonpay.com/")).toBeNull();
    expect(verifyCheckoutUrl("https://moonpay.com.evil.example/")).toBeNull();
    expect(verifyCheckoutUrl("https://user:pass@buy.moonpay.com/")).toBeNull();
    expect(verifyCheckoutUrl("https://unknown.example/checkout")).toBeNull();

    expect(
      verifyCheckoutDestination(
        `https://buy.moonpay.com/v2/buy?walletAddress=${WALLET}&currencyCode=usdc_sol`,
        WALLET,
      ),
    ).toBe("yes");
    expect(
      verifyCheckoutDestination(
        "https://buy.moonpay.com/v2/buy?walletAddress=OtherWallet111&currencyCode=usdc_sol",
        WALLET,
      ),
    ).toBe("no");
    expect(
      verifyCheckoutDestination(
        `https://buy.moonpay.com/v2/buy?walletAddress=${WALLET}&currencyCode=usdc`,
        WALLET,
      ),
    ).toBe("no");
    expect(
      verifyCheckoutDestination(
        `https://exchange.mercuryo.io/?address=${WALLET}&currency=USDC&network=SOLANA`,
        WALLET,
      ),
    ).toBe("yes");
    expect(
      verifyCheckoutDestination(
        `https://ramp.alchemypay.org/?address=${WALLET}&crypto=USDC&network=SOL`,
        WALLET,
      ),
    ).toBe("yes");
    expect(
      verifyCheckoutDestination(
        `https://app.swapped.com/?walletAddress=${WALLET}&currencyCode=USDC_SOLANA`,
        WALLET,
      ),
    ).toBe("yes");
    expect(verifyCheckoutDestination("https://checkout.banxa.com/?token=encrypted", WALLET)).toBe(
      "sealed",
    );

    const goodTopper = `https://app.topperpay.com/?bt=${makeJwt({
      target: { address: WALLET, asset: "USDC", network: "solana" },
    })}`;
    const badTopper = `https://app.topperpay.com/?bt=${makeJwt({
      target: { address: "Other", asset: "USDC", network: "solana" },
    })}`;
    expect(verifyCheckoutDestination(goodTopper, WALLET)).toBe("yes");
    expect(verifyCheckoutDestination(badTopper, WALLET)).toBe("no");
  });

  it("classifies Privy funding results and user exits honestly", () => {
    expect(classifyCardResult({ status: "confirmed" })).toBe("done");
    expect(classifyCardResult({ status: "submitted" })).toBe("closed");
    expect(classifyCardResult(null)).toBe("closed");
    expect(classifyFundingError(new Error("User exited flow"))).toBe("closed");
    expect(classifyFundingError("USER_EXITED")).toBe("closed");
    expect(classifyFundingError(new Error("Fiat onramp is not enabled"))).toBe("failed");
  });
});
