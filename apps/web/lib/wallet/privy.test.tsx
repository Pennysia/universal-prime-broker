import { type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { Avatar } from "../../components/wallet/Avatar";
import { PrivyWalletButtonView } from "../../components/wallet/PrivyWalletButtonView";
import { SignInModalView, type SignInModalViewProps } from "../../components/wallet/SignInModal";
import { WalletButton } from "../../components/wallet/WalletButton";
import { markup, structure } from "../ui/testing";
import type { PrivySnapshot } from "./privy-bridge";
import {
  isInAppBrowser,
  PRIVY_IN_APP_LOGIN_METHODS,
  PRIVY_LOGIN_METHODS,
  parsePrivyAppId,
} from "./privy-config";
import {
  errorText,
  isCaptchaError,
  isMissingPasskeyError,
  type PasskeyFlowPatch,
  runPasskeyContinue,
  selectActiveWallet,
  signPrivyAllTransactions,
  signPrivyMessage,
} from "./privy-helpers";
import { PrivyWalletProvider, toWalletState } from "./privy-lazy";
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
  it("enables biometric passkeys in both standard and in-app browser login flows", () => {
    expect(PRIVY_LOGIN_METHODS).toContain("passkey");
    expect(PRIVY_LOGIN_METHODS).toContain("google");
    expect(PRIVY_IN_APP_LOGIN_METHODS).toContain("passkey");
    expect(PRIVY_IN_APP_LOGIN_METHODS).not.toContain("google");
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

  it("shows Avatar and embedded wallet menu including Export wallet (private key)", () => {
    const connected: WalletState = {
      status: "connected",
      name: "Pennysia wallet",
      address: ADDR,
      error: null,
    };
    const html = render(
      connected,
      { ...baseAuth, signedIn: true, embedded: true, exportKey: asyncNoop },
      true,
    );
    expect(html).toContain("<svg ");
    expect(html).toContain("1111…1111");
    expect(html).toContain("Pennysia wallet");
    expect(html).toContain("Copy address");
    expect(html).toContain('href="/portfolio"');
    expect(html).toContain('href="/report?wallet=11111111111111111111111111111111"');
    expect(html).toContain("Export wallet (private key)");
    expect(html).toContain("Sign out");
  });

  it("omits Export wallet (private key) for external Solana wallets connected through Privy", () => {
    const connected: WalletState = {
      status: "connected",
      name: "Phantom",
      address: ADDR,
      error: null,
    };
    const html = render(
      connected,
      { ...baseAuth, signedIn: true, embedded: false, exportKey: null },
      true,
      true,
    );
    expect(html).toContain("Phantom");
    expect(html).toContain("Address copied");
    expect(html).not.toContain("Export wallet (private key)");
    expect(html).toContain("Sign out");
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

  it("renders Email above the or divider and Google, Apple, Passkey, and Wallet in order below with zero inline styles", () => {
    const html = markup(<SignInModalView {...baseProps} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("Sign in to start trading");
    expect(html).toContain('placeholder="your@email.com"');
    expect(html).toContain(">Continue<");
    expect(html).toContain(">or<");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Continue with Apple");
    expect(html).toContain("Continue with passkey");
    expect(html).toContain("Continue with a wallet");
    expect(html).not.toContain("I have a passkey");
    expect(html).not.toContain("Create passkey");
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain("Protected by Privy");
    expect(html.indexOf("your@email.com")).toBeLessThan(html.indexOf(">or<"));
    expect(html.indexOf(">or<")).toBeLessThan(html.indexOf("Continue with Google"));
    expect(html.indexOf("Continue with Google")).toBeLessThan(html.indexOf("Continue with Apple"));
    expect(html.indexOf("Continue with Apple")).toBeLessThan(html.indexOf("Continue with passkey"));
    expect(html.indexOf("Continue with passkey")).toBeLessThan(
      html.indexOf("Continue with a wallet"),
    );
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders the inline one-click passkey creation fallback when passkeyFallback is true", () => {
    const html = markup(<SignInModalView {...baseProps} passkeyFallback />);
    expect(html).toContain("No passkey found on this device");
    expect(html).toContain("Create a new passkey");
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
  it("handles passkey errors, captcha errors, errorText, and active wallet selection", () => {
    expect(isMissingPasskeyError(new Error("No passkey found for this origin"))).toBe(true);
    expect(isMissingPasskeyError("credential not_found")).toBe(true);
    expect(isMissingPasskeyError(new Error("Unrecognized credential"))).toBe(true);
    expect(isMissingPasskeyError(new Error("The operation was aborted by user"))).toBe(false);
    expect(isMissingPasskeyError("exited_auth_flow")).toBe(false);
    expect(isCaptchaError(new Error("Turnstile verification failed"))).toBe(true);
    expect(isCaptchaError("network_error")).toBe(false);
    expect(errorText(new Error("Specific error"), "fallback")).toBe("Specific error");
    expect(errorText("", "fallback")).toBe("fallback");
    expect(errorText(null, "fallback")).toBe("fallback");
    const ext = { address: "Ext111", standardWallet: { name: "Phantom" } };
    const emb = { address: "Emb222", standardWallet: { name: "Privy" } };
    expect(selectActiveWallet(false, "Ext111", [ext, emb])).toBeNull();
    expect(selectActiveWallet(true, "Ext111", [ext, emb])).toBe(ext);
    expect(selectActiveWallet(true, undefined, [ext, emb])).toBe(emb);
    expect(selectActiveWallet(true, undefined, [ext])).toBe(ext);
    expect(selectActiveWallet(true, undefined, [])).toBeNull();
  });

  it("runPasskeyContinue marks known on login, auto-falls back to signup on missing credential, and shows inline prompt when chained signup fails", async () => {
    let known = false;
    const patches: PasskeyFlowPatch[] = [];
    await runPasskeyContinue({
      loginWithPasskey: async () => undefined,
      signupWithPasskey: async () => {
        throw new Error("should not run");
      },
      patch: (u) => patches.push(u),
      markKnown: () => {
        known = true;
      },
    });
    expect(known).toBe(true);
    expect(patches).toEqual([{ busy: "passkey", error: null, passkeyFallback: false }]);

    let signedUp = false;
    const fallbackPatches: PasskeyFlowPatch[] = [];
    await runPasskeyContinue({
      loginWithPasskey: async () => {
        throw new Error("No passkey found");
      },
      signupWithPasskey: async () => {
        signedUp = true;
      },
      patch: (u) => fallbackPatches.push(u),
      markKnown: () => undefined,
    });
    expect(signedUp).toBe(true);
    expect(fallbackPatches).toContainEqual({ busy: "passkey-signup" });

    const gesturePatches: PasskeyFlowPatch[] = [];
    await runPasskeyContinue({
      loginWithPasskey: async () => {
        throw new Error("No credential found");
      },
      signupWithPasskey: async () => {
        throw new Error("NotAllowedError: user activation required");
      },
      patch: (u) => gesturePatches.push(u),
      markKnown: () => undefined,
    });
    expect(gesturePatches.at(-1)).toEqual({ busy: null, error: null, passkeyFallback: true });

    const cancelPatches: PasskeyFlowPatch[] = [];
    await runPasskeyContinue({
      loginWithPasskey: async () => {
        throw new Error("User rejected the request");
      },
      signupWithPasskey: async () => {
        throw new Error("should not run");
      },
      patch: (u) => cancelPatches.push(u),
      markKnown: () => undefined,
    });
    expect(cancelPatches.at(-1)).toEqual({ busy: null });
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
