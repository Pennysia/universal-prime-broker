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
 * Privy login methods: includes WebAuthn passkeys (Face ID / Touch ID / Windows Hello)
 * alongside email, OAuth, and external Solana wallets. In-app webviews omit Google OAuth.
 */
export const PRIVY_LOGIN_METHODS = ["passkey", "email", "google", "apple", "wallet"] as const;
export const PRIVY_IN_APP_LOGIN_METHODS = ["passkey", "email", "apple", "wallet"] as const;
