/**
 * Privy sign-in configuration. `NEXT_PUBLIC_PRIVY_APP_ID` is a public client identifier
 * (never a secret); when unset or invalid, the app falls back to Wallet Standard browser wallets.
 */
const PRIVY_ID = /^[a-z0-9]{10,64}$/i;

export function parsePrivyAppId(raw: string | null | undefined): string | null {
  const id = raw?.trim();
  return id && PRIVY_ID.test(id) ? id : null;
}

export function privyAppId(env: NodeJS.ProcessEnv = process.env): string | null {
  return parsePrivyAppId(env["NEXT_PUBLIC_PRIVY_APP_ID"]);
}

/**
 * True inside embedded social/chat webviews where Google OAuth popups are blocked.
 * Used to omit Google from the Privy login modal and show a helpful tip.
 */
const IN_APP_UA =
  /FBAN|FBAV|Instagram|Line\/|Twitter|X\/|Telegram|WeChat|MicroMessenger|Snapchat|TikTok|Discord|;\s*wv\)/i;

export function isInAppBrowser(userAgent: string): boolean {
  return IN_APP_UA.test(userAgent);
}

/**
 * Privy login methods: email and OAuth (Google / Apple) with Privy embedded Solana wallets.
 * External wallet sign-in is disabled; in-app webviews omit Google OAuth.
 */
export const PRIVY_LOGIN_METHODS = ["email", "google", "apple"] as const;
export const PRIVY_IN_APP_LOGIN_METHODS = ["email", "apple"] as const;

export type PrivyFundingEnv = "sandbox" | "production";

export interface PrivyFundingConfig {
  readonly cardEnabled: boolean;
  readonly bankEnabled: boolean;
  readonly environment: PrivyFundingEnv;
}

/** Card top-up is enabled by default whenever Privy is configured, unless explicitly `"off"`. */
export function cardTopUpOn(env: Readonly<Record<string, string | undefined>>): boolean {
  if (parsePrivyAppId(env["NEXT_PUBLIC_PRIVY_APP_ID"]) === null) return false;
  return env["NEXT_PUBLIC_CARD_TOPUP"]?.trim().toLowerCase() !== "off";
}

/** Bank deposit via Bridge stays off (Coming soon) unless explicitly `"on"` with Privy set. */
export function bankDepositOn(env: Readonly<Record<string, string | undefined>>): boolean {
  if (parsePrivyAppId(env["NEXT_PUBLIC_PRIVY_APP_ID"]) === null) return false;
  return env["NEXT_PUBLIC_BANK_DEPOSIT"]?.trim().toLowerCase() === "on";
}

/** Fails safe to `"sandbox"` unless `NEXT_PUBLIC_FUNDING_ENV` is explicitly `"production"`. */
export function fundingEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): PrivyFundingEnv {
  return env["NEXT_PUBLIC_FUNDING_ENV"]?.trim().toLowerCase() === "production"
    ? "production"
    : "sandbox";
}

/** True when any Privy fiat funding rail (card or bank) is enabled. */
export function cashFundingOn(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return cardTopUpOn(env) || bankDepositOn(env);
}

/** Reads Privy fiat funding flags from server/build environment (single authorized reader). */
export function privyFundingConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): PrivyFundingConfig {
  return {
    cardEnabled: cardTopUpOn(env),
    bankEnabled: bankDepositOn(env),
    environment: fundingEnvironment(env),
  };
}
