import { type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProfileCredentialsCard } from "../../components/pages/ProfileCredentialsCard";
import { Avatar } from "../../components/wallet/Avatar";
import { PrivyWalletButtonView } from "../../components/wallet/PrivyWalletButtonView";
import { SignInModalView, type SignInModalViewProps } from "../../components/wallet/SignInModal";
import { WalletButton } from "../../components/wallet/WalletButton";
import { markup, structure } from "../ui/testing";
import { NOT_READY_ERROR, type PrivySnapshot } from "./privy-bridge";
import {
  isInAppBrowser,
  PRIVY_IN_APP_LOGIN_METHODS,
  PRIVY_LOGIN_METHODS,
  parsePrivyAppId,
} from "./privy-config";
import {
  buildPrivyConfig,
  errorText,
  isCaptchaError,
  selectActiveWallet,
  signPrivyAllTransactions,
  signPrivyMessage,
} from "./privy-helpers";
import {
  LOAD_TIMEOUT_MS,
  loadWithTimeout,
  PrivyWalletProvider,
  READY_TIMEOUT_MS,
  resolvePrivyAuth,
  toWalletState,
} from "./privy-lazy";
import { WalletError, type WalletState } from "./store";
import type { WalletAuth } from "./WalletProvider";

const noop = () => {};
const asyncNoop = async () => {};
const ADDR = wallet("11111111111111111111111111111111");

const DISCONNECTED: WalletState = {
  status: "disconnected",
  name: null,
  address: null,
  error: null,
};

function makeSnapshot(patch: Partial<PrivySnapshot> = {}): PrivySnapshot {
  return {
    ready: true,
    authenticated: false,
    address: null,
    walletName: null,
    embedded: false,
    authError: null,
    openSignIn: noop,
    signOut: asyncNoop,
    signTransaction: async (_tx: Uint8Array, _expiresAt: UnixMs) => new Uint8Array(),
    signMessage: async (_msg: Uint8Array) => new Uint8Array(64).fill(1),
    signAllTransactions: async () => [],
    exportKey: null,
    ...patch,
  };
}

describe("parsePrivyAppId", () => {
  it("returns null for unset, blank, whitespace-only, or malformed values", () => {
    expect(parsePrivyAppId(undefined)).toBeNull();
    expect(parsePrivyAppId("")).toBeNull();
    expect(parsePrivyAppId("   \t\n ")).toBeNull();
    expect(parsePrivyAppId("short")).toBeNull();
    expect(parsePrivyAppId("bad id with spaces")).toBeNull();
    expect(parsePrivyAppId("<script>alert(1)</script>")).toBeNull();
  });

  it("trims and returns a non-empty app id", () => {
    expect(parsePrivyAppId("  clprivy12345  ")).toBe("clprivy12345");
  });
});

describe("isInAppBrowser", () => {
  it("detects common mobile in-app webviews that block Google OAuth", () => {
    expect(isInAppBrowser("Mozilla/5.0 (iPhone) Instagram 312.0.0")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14) FBAN/FBIOS")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 Line/14.1.0")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 MicroMessenger/8.0")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36")).toBe(true);
  });

  it("returns false for regular desktop and mobile browsers", () => {
    expect(isInAppBrowser("Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131.0.0.0")).toBe(
      false,
    );
    expect(isInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1")).toBe(false);
    expect(isInAppBrowser("")).toBe(false);
  });
});

describe("Privy login methods", () => {
  it("enables email, Google, and Apple without external wallets or passkey, omitting Google in-app", () => {
    expect(PRIVY_LOGIN_METHODS).toEqual(["email", "google", "apple"]);
    expect(PRIVY_IN_APP_LOGIN_METHODS).toEqual(["email", "apple"]);
    const config = buildPrivyConfig("nonce-1");
    expect(config.loginMethods).toEqual(["email", "google", "apple"]);
    expect(config.externalWallets).toBeUndefined();
    expect(config.appearance?.walletList).toBeUndefined();
    expect(config.embeddedWallets?.solana?.createOnLogin).toBe("all-users");
  });
});

describe("toWalletState", () => {
  it("maps null and signed-out snapshots to disconnected", () => {
    expect(toWalletState(null)).toEqual(DISCONNECTED);
    expect(toWalletState(makeSnapshot({ authenticated: false }))).toEqual(DISCONNECTED);
  });

  it("maps authenticated without an address to connecting", () => {
    expect(toWalletState(makeSnapshot({ authenticated: true, address: null }))).toEqual({
      status: "connecting",
      name: "Pennysia wallet",
      address: null,
      error: null,
    });
  });

  it("maps authenticated with an address to connected", () => {
    expect(
      toWalletState(
        makeSnapshot({
          authenticated: true,
          address: ADDR,
          walletName: "Pennysia wallet",
          embedded: true,
        }),
      ),
    ).toEqual({
      status: "connected",
      name: "Pennysia wallet",
      address: ADDR,
      error: null,
    });
  });
});

describe("PrivyWalletProvider SSR", () => {
  it("renders a single Sign in button in loading state without invoking the lazy loader during SSR", () => {
    let loaded = false;
    const html = markup(
      <PrivyWalletProvider
        appId="cltestapp"
        nonce="AAECAwQFBgcICQoLDA0ODw=="
        load={async () => {
          loaded = true;
          return () => null;
        }}
      >
        <WalletButton />
      </PrivyWalletProvider>,
    );
    expect(loaded).toBe(false);
    expect(html).not.toContain(">Log in<");
    expect(html).not.toContain(">Sign up<");
    expect(html).toContain(">Loading…<");
    expect(html).not.toMatch(/ style\s*=/);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stops loading after READY_TIMEOUT_MS when snapshot.ready stays false while keeping openSignIn clickable", () => {
    let opened = false;
    const snap = makeSnapshot({
      ready: false,
      openSignIn: () => {
        opened = true;
      },
    });
    const retry = () => {};
    expect(resolvePrivyAuth(null, false, false, retry).loading).toBe(true);
    expect(resolvePrivyAuth(snap, false, false, retry).loading).toBe(true);

    const afterTimeout = resolvePrivyAuth(snap, false, true, retry);
    expect(afterTimeout.loading).toBe(false);
    expect(afterTimeout.openSignIn).toBe(snap.openSignIn);
    afterTimeout.openSignIn?.();
    expect(opened).toBe(true);

    const nullTimedOut = resolvePrivyAuth(null, false, true, retry);
    expect(nullTimedOut.loading).toBe(false);
    expect(nullTimedOut.openSignIn).toBe(retry);

    const onFailed = resolvePrivyAuth(null, true, false, retry);
    expect(onFailed.loading).toBe(false);
    expect(onFailed.openSignIn).toBe(retry);
    expect(READY_TIMEOUT_MS).toBe(2_500);
    expect(NOT_READY_ERROR).toContain("domain");
  });

  it("times out a hanging lazy chunk load cleanly with fake timers", async () => {
    vi.useFakeTimers();
    const pending = loadWithTimeout(() => new Promise<string>(() => {}), LOAD_TIMEOUT_MS);
    const handled = pending.catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);
    const err = await handled;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("privy_load_timeout");

    const fast = await loadWithTimeout(async () => "loaded", LOAD_TIMEOUT_MS);
    expect(fast).toBe("loaded");
  });
});

describe("Avatar", () => {
  it("renders a pure SVG gradient and person silhouette with zero inline styles", () => {
    const html = markup(<Avatar address={ADDR} size={36} />);
    expect(html).toContain("<svg ");
    expect(html).toContain('width="36"');
    expect(html).toContain('height="36"');
    expect(html).toContain("<radialGradient ");
    expect(html).toContain("<clipPath ");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("PrivyWalletButtonView", () => {
  const baseAuth: WalletAuth = {
    mode: "privy",
    embedded: false,
    signedIn: false,
    loading: false,
    authError: null,
    openSignIn: noop,
    exportKey: null,
  };

  const render = (state: WalletState, auth: WalletAuth, open: boolean, copied = false) =>
    structure(
      <PrivyWalletButtonView
        state={state}
        auth={auth}
        open={open}
        copied={copied}
        onToggle={noop}
        onClose={noop}
        onSignIn={noop}
        onCopy={noop}
        onExportKey={noop}
        onSignOut={noop}
      />,
    );

  it("shows a single Sign in button when signed out and ready", () => {
    const html = render(DISCONNECTED, baseAuth, false);
    expect(html).toContain(">Sign in<");
    expect(html).not.toContain(">Log in<");
    expect(html).not.toContain(">Sign up<");
    expect(html).not.toContain('disabled=""');
  });

  it("disables the button and shows Loading… while Privy boots", () => {
    const html = render(DISCONNECTED, { ...baseAuth, loading: true }, false);
    expect(html).toContain(">Loading…<");
    expect(html).not.toContain(">Sign in<");
    expect(html.match(/disabled=""/g)).toHaveLength(1);
  });

  it("never renders authError text beside the Sign in button in the navbar", () => {
    const html = render(
      DISCONNECTED,
      { ...baseAuth, authError: "Sign-in failed (passkey_not_allowed)." },
      false,
    );
    expect(html).toContain(">Sign in<");
    expect(html).not.toContain("passkey_not_allowed");
    expect(html).not.toContain('role="status"');
  });

  it("shows setup fallback when authenticated before a wallet is ready", () => {
    const html = render(DISCONNECTED, { ...baseAuth, signedIn: true }, false);
    expect(html).toContain("Setting up wallet… · Sign out");
  });

  it("links the desktop Avatar directly to /profile and renders embedded controls on ProfileCredentialsCard", () => {
    const connected: WalletState = {
      status: "connected",
      name: "Pennysia wallet",
      address: ADDR,
      error: null,
    };
    const auth = {
      ...baseAuth,
      signedIn: true,
      embedded: true,
      email: "trader@pennysia.com",
      loginMethod: "Google",
      exportKey: asyncNoop,
    };
    const navHtml = render(connected, auth, true);
    expect(navHtml).toContain("<svg ");
    expect(navHtml).toContain("1111…1111");
    expect(navHtml).toContain('href="/profile"');

    const renderProfile = (walletName: string, auth: WalletAuth, copied: boolean) =>
      structure(
        <ProfileCredentialsCard
          connectedAddress={ADDR}
          walletName={walletName}
          auth={auth}
          copied={copied}
          onCopy={noop}
          onDeposit={noop}
          onWithdraw={noop}
          onExportKey={noop}
          onSignOut={noop}
          onSignIn={noop}
        />,
      );

    const profileHtml = renderProfile("Pennysia wallet", auth, false);
    expect(profileHtml).toContain("trader@pennysia.com");
    expect(profileHtml).toContain("Signed in with Google");
    expect(profileHtml).toContain("Pennysia wallet");
    expect(profileHtml).toContain("Copy address");
    expect(profileHtml).toContain("Export wallet (private key)");
    expect(profileHtml).toContain("Sign out");

    const extHtml = renderProfile(
      "Phantom",
      { ...baseAuth, signedIn: true, embedded: false, exportKey: null },
      true,
    );
    expect(extHtml).toContain("Phantom");
    expect(extHtml).toContain("Address copied");
    expect(extHtml).not.toContain("Export wallet (private key)");
    expect(extHtml).toContain("Sign out");
  });
});

describe("SignInModalView", () => {
  const baseProps: SignInModalViewProps = {
    open: true,
    step: "choose",
    email: "",
    code: "",
    busy: null,
    error: null,
    onEmailChange: noop,
    onCodeChange: noop,
    onSubmitEmail: noop,
    onSubmitCode: noop,
    onResendCode: noop,
    onChangeEmail: noop,
    onMethod: noop,
    onClose: noop,
  };

  it("renders nothing when closed", () => {
    expect(markup(<SignInModalView {...baseProps} open={false} />)).toBe("");
  });

  it("renders Email above the or divider and Google and Apple below without external wallet, passkey, or inline styles", () => {
    const html = markup(<SignInModalView {...baseProps} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("Sign in to start trading");
    expect(html).toContain('placeholder="your@email.com"');
    expect(html).toContain(">Continue<");
    expect(html).toContain(">or<");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Continue with Apple");
    expect(html).not.toContain("Continue with a wallet");
    expect(html.toLowerCase()).not.toContain("passkey");
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain("Protected by");
    expect(html).toContain(">privy<");
    expect(html).toContain("<ellipse");
    expect(html.indexOf("your@email.com")).toBeLessThan(html.indexOf(">or<"));
    expect(html.indexOf(">or<")).toBeLessThan(html.indexOf("Continue with Google"));
    expect(html.indexOf("Continue with Google")).toBeLessThan(html.indexOf("Continue with Apple"));
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders the 6-digit email verification code step and error status cleanly", () => {
    const html = markup(
      <SignInModalView
        {...baseProps}
        step="code"
        email="trader@pennysia.com"
        code="123456"
        error="Invalid verification code."
      />,
    );
    expect(html).toContain("Enter the 6-digit code sent to");
    expect(html).toContain("trader@pennysia.com");
    expect(html).toContain(">Verify<");
    expect(html).toContain(">Resend code<");
    expect(html).toContain(">Change email<");
    expect(html).toContain("Invalid verification code.");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("privy-helpers", () => {
  it("handles captcha errors, errorText, and active wallet selection", () => {
    expect(isCaptchaError(new Error("Turnstile verification failed"))).toBe(true);
    expect(isCaptchaError("network_error")).toBe(false);
    expect(errorText(new Error("Specific error"), "fallback")).toBe("Specific error");
    expect(errorText("", "fallback")).toBe("fallback");
    expect(errorText(null, "fallback")).toBe("fallback");
    const ext = { address: "Ext111", standardWallet: { name: "Phantom" } };
    const emb = { address: "Emb222", standardWallet: { name: "Privy" } };
    const emb2 = { address: "Emb333", standardWallet: { name: "Privy" } };
    expect(selectActiveWallet(false, "Emb222", [ext, emb])).toBeNull();
    expect(selectActiveWallet(true, "Ext111", [ext, emb])).toBe(emb);
    expect(selectActiveWallet(true, "Emb333", [ext, emb, emb2])).toBe(emb2);
    expect(selectActiveWallet(true, undefined, [ext, emb])).toBe(emb);
    expect(selectActiveWallet(true, undefined, [ext])).toBeNull();
    expect(selectActiveWallet(true, undefined, [])).toBeNull();
  });

  it("signPrivyMessage verifies 64-byte signature and maps rejections and disconnects", async () => {
    const msg = new TextEncoder().encode('{"type":"create_market_order"}');
    const goodSig = new Uint8Array(64).fill(5);
    expect(await signPrivyMessage({}, ADDR, async () => ({ signature: goodSig }), msg)).toEqual(
      goodSig,
    );
    await expect(
      signPrivyMessage(null, null, async () => ({ signature: goodSig }), msg),
    ).rejects.toMatchObject({ code: "not_connected" });
    const rejectSign = async () => {
      throw Object.assign(new Error("User rejected"), { code: 4001 });
    };
    await expect(signPrivyMessage({}, ADDR, rejectSign, msg)).rejects.toMatchObject({
      code: "rejected",
    });
    await expect(
      signPrivyMessage({}, ADDR, async () => ({ signature: new Uint8Array(64) }), msg),
    ).rejects.toMatchObject({ code: "failed" });
  });

  it("signPrivyAllTransactions signs sequentially and refuses tampered or expired bytes", async () => {
    const mkTx = (tag: number) => {
      const b = new Uint8Array(1 + 64 + 4);
      b[0] = 1;
      b.set([0x80, 1, 2, tag], 65);
      return b;
    };
    const [tx1, tx2] = [mkTx(1), mkTx(2)];
    const seen: number[] = [];
    const okSign = async ({ transaction }: { transaction: Uint8Array }) => {
      seen.push(transaction.at(-1) ?? 0);
      const out = transaction.slice();
      out.fill(8, 1, 65);
      return { signedTransaction: out };
    };
    const signed = await signPrivyAllTransactions(
      {},
      ADDR,
      okSign,
      [
        { wire: tx1, expiresAt: unixMs(2_000) },
        { wire: tx2, expiresAt: unixMs(3_000) },
      ],
      () => 1_000,
    );
    expect(seen).toEqual([1, 2]);
    expect(signed).toHaveLength(2);
    const tamperSign = async ({ transaction }: { transaction: Uint8Array }) => {
      const out = transaction.slice();
      out.fill(8, 1, 65);
      out[out.length - 1] = 255;
      return { signedTransaction: out };
    };
    await expect(
      signPrivyAllTransactions(
        {},
        ADDR,
        tamperSign,
        [{ wire: tx1, expiresAt: unixMs(2_000) }],
        () => 1_000,
      ),
    ).rejects.toBeInstanceOf(WalletError);
    await expect(
      signPrivyAllTransactions(
        {},
        ADDR,
        okSign,
        [{ wire: tx1, expiresAt: unixMs(1_000) }],
        () => 1_000,
      ),
    ).rejects.toMatchObject({ code: "expired" });
  });
});
