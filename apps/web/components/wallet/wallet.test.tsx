import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unixMs, wallet } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { markup, structure } from "../../lib/ui/testing";
import { walletErrorLine } from "../../lib/wallet/copy";
import { type UsableWallet, usable } from "../../lib/wallet/discover";
import { createWalletStore, WalletError, type WalletState } from "../../lib/wallet/store";
import { fakeWallet } from "../../lib/wallet/testing";
import { PrivyWalletButtonView } from "./PrivyWalletButtonView";
import { SignInModalView } from "./SignInModal";
import { shouldDismissSheet } from "./use-sheet-drag";
import { WalletButtonView } from "./WalletButton";
import { WalletPicker } from "./WalletPicker";

const noop = () => {};
const DISCONNECTED: WalletState = {
  status: "disconnected",
  name: null,
  address: null,
  error: null,
};
const WALLETS = [
  { name: "Phantom", icon: "data:image/png;base64,AAAA" },
  { name: "Backpack", icon: null },
];

describe("WalletPicker", () => {
  it("lists every usable wallet with its icon or initial", () => {
    expect(structure(<WalletPicker wallets={WALLETS} connecting={null} onPick={noop} />)).toBe(
      '<ul aria-label="Wallets">' +
        '<li><button type="button"><img src="data:image/png;base64,AAAA" alt="" width="24" height="24"/><span>Phantom</span></button></li>' +
        '<li><button type="button"><span aria-hidden="true">B</span><span>Backpack</span></button></li>' +
        "</ul>",
    );
  });

  it("disables every option while one connects and offers Cancel when wired", () => {
    const html = structure(
      <WalletPicker wallets={WALLETS} connecting="Phantom" onPick={noop} onCancel={noop} />,
    );
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain("Phantom…");
    expect(html).toContain('<button type="button">Cancel</button>');
  });

  it("shows connect errors with role=alert", () => {
    const html = structure(
      <WalletPicker wallets={WALLETS} connecting={null} error="timeout" onPick={noop} />,
    );
    expect(html).toContain('<p role="alert">The wallet did not answer in time.</p>');
  });

  it("says so when there is no wallet", () => {
    expect(structure(<WalletPicker wallets={[]} connecting={null} onPick={noop} />)).toBe(
      "<p>No Solana wallet found</p>",
    );
  });
});

describe("WalletButtonView", () => {
  const view = (state: WalletState, open: boolean) =>
    structure(
      <WalletButtonView
        state={state}
        wallets={WALLETS}
        open={open}
        onToggle={noop}
        onPick={noop}
        onCancel={noop}
        onDisconnect={noop}
      />,
    );

  it.each<[string, WalletState, boolean, string[], string[]]>([
    ["closed", DISCONNECTED, false, [">Connect<"], ["Phantom"]],
    ["picker", DISCONNECTED, true, [">Connect<", "Phantom", "Backpack"], ["Disconnect"]],
    [
      "declined",
      { ...DISCONNECTED, error: "rejected" },
      true,
      ["Declined in the wallet."],
      ["Disconnect"],
    ],
    [
      "connecting",
      { status: "connecting", name: "Phantom", address: null, error: null },
      false,
      ["Connecting…"],
      [],
    ],
    [
      "connecting open",
      { status: "connecting", name: "Phantom", address: null, error: null },
      true,
      ["Connecting…", "Phantom…", ">Cancel<"],
      ["Disconnect"],
    ],
    [
      "connected",
      {
        status: "connected",
        name: "Phantom",
        address: wallet("11111111111111111111111111111111"),
        error: null,
      },
      true,
      ["1111…1111", 'title="Phantom"', "Disconnect", 'href="/report?wallet=111111'],
      ["Backpack", ">Connect<"],
    ],
  ])("%s", (_, state, open, has, hasNot) => {
    const html = view(state, open);
    for (const text of has) expect(html).toContain(text);
    for (const text of hasNot) expect(html).not.toContain(text);
  });
});

describe("wallet signing error copy and store batch/message guards", () => {
  it("explains unsupported message signing cleanly", () => {
    expect(walletErrorLine("unsupported")).toBe("This wallet cannot sign messages.");
  });

  it("refuses signMessage when unsupported and refuses tampered signAllTransactions bytes", async () => {
    const clock = fixedClock();
    const store = createWalletStore({ clock, timers: fakeTimers(clock) });
    const fake = fakeWallet({ name: "BasicWallet", signMessage: false });
    await store.connect(usable(fake.wallet) as UsableWallet);
    const signer = store.signer();
    expect(signer).not.toBeNull();
    await expect(signer?.signMessage(new Uint8Array([1, 2]))).rejects.toMatchObject({
      code: "unsupported",
    });

    const wire = new Uint8Array(1 + 64 + 4);
    wire[0] = 1;
    wire.set([0x80, 1, 2, 3], 65);
    fake.behaviour = "tamper";
    await expect(
      signer?.signAllTransactions([{ wire, expiresAt: unixMs(clock.now() + 5_000) }]),
    ).rejects.toBeInstanceOf(WalletError);
  });
});

describe("SignInModalView", () => {
  it("highlights Continue with Google with primary surface, breathable card sizing, and full-width legal footer", () => {
    const html = markup(
      <SignInModalView
        open
        step="choose"
        email=""
        code=""
        busy={null}
        error={null}
        onEmailChange={noop}
        onCodeChange={noop}
        onSubmitEmail={noop}
        onSubmitCode={noop}
        onResendCode={noop}
        onChangeEmail={noop}
        onMethod={noop}
        onClose={noop}
      />,
    );
    expect(html).toContain('width="44" height="44"');
    const buttons = html.split("</button>");
    const googleBtn = buttons.find((b) => b.includes("Continue with Google")) ?? "";
    const appleBtn = buttons.find((b) => b.includes("Continue with Apple")) ?? "";
    expect(googleBtn).toContain("methodBtnPrimary");
    expect(appleBtn).not.toContain("methodBtnPrimary");
    expect(html).not.toContain("Continue with a wallet");
    expect(html).toContain("By continuing, you agree to");
    expect(html).not.toContain("Pennysia&#x27;s");
    expect(html).toContain("Terms of Use");
    expect(html).toContain("Privacy Notice");
    expect(html).toContain("Protected by");
    expect(html).toContain("privy");
    expect(html).not.toMatch(/ style\s*=/);

    const css = readFileSync(join(import.meta.dirname, "SignInModal.module.css"), "utf8");
    const mobileIdx = css.indexOf("@media (max-width: 760px)");
    expect(mobileIdx).toBeGreaterThan(0);
    // Desktop & tablet: centered dialog; mobile only: full-width bottom sheet.
    expect(css.slice(0, mobileIdx)).toContain("align-items: center;");
    expect(css.slice(0, mobileIdx)).toContain("width: min(496px, 100%);");
    expect(css.slice(0, mobileIdx)).toContain("padding: 44px 40px 36px;");
    expect(css.slice(mobileIdx)).toContain("align-items: flex-end;");
    expect(css.slice(mobileIdx)).toContain("width: 100%;");
    expect(css.slice(mobileIdx)).not.toContain("height: 48px;");
    expect(css).toContain("z-index: 120;");
    expect(css).toContain("@keyframes cardIn");
    expect(css).toContain("@keyframes cardOut");
    expect(css).toContain("@keyframes sheetIn");
    expect(css).toContain("@keyframes sheetOut");
    expect(css).toContain("var(--sheet-drag)");
    expect(css).toContain(".backdrop::before");
    expect(css).not.toContain("--sheet-backdrop-opacity");
    expect(css).toContain('.card[data-settled="true"]');
    expect(css).toContain('.card[data-dragging="true"]');
    expect(css).toContain('.card[data-snap="true"]');
    expect(css).toContain('.card[data-state="closing"]');
    expect(shouldDismissSheet(10, 0.1)).toBe(false);
    expect(shouldDismissSheet(88, 0)).toBe(true);
    expect(shouldDismissSheet(30, 0.6)).toBe(true);
    expect(shouldDismissSheet(18, 0.8)).toBe(false);
    expect(css).toContain(".methodBtnPrimary");
    expect(css).toContain(':global(:root[data-theme="dark"]) .dividerLine');
    expect(css).toContain("background: var(--primary);");
    expect(css).toContain("color: var(--on-primary);");
    expect(css).not.toContain("36ch");
  });
});

describe("PrivyWalletButtonView", () => {
  it("renders a primary Deposit button to the left of the compact 30px avatar button when signed in", () => {
    const addr = wallet("11111111111111111111111111111111");
    const html = markup(
      <PrivyWalletButtonView
        state={{ status: "connected", name: "Pennysia wallet", address: addr, error: null }}
        auth={{
          mode: "privy",
          loading: false,
          signedIn: true,
          embedded: true,
          authError: null,
          openSignIn: noop,
          exportKey: null,
        }}
        open={false}
        copied={false}
        onToggle={noop}
        onClose={noop}
        onSignIn={noop}
        onCopy={noop}
        onDeposit={noop}
        onWithdraw={noop}
        onExportKey={noop}
        onSignOut={noop}
      />,
    );
    expect(html).toContain(">Deposit<");
    expect(html).toContain("primaryButton");
    expect(html).toContain('href="/profile"');
    expect(html).toContain("profileAnchor");
    expect(html).toContain('width="30" height="30"');
    expect(html.indexOf(">Deposit<")).toBeLessThan(html.indexOf('aria-label="Account 1111…1111"'));
    expect(html).not.toMatch(/ style\s*=/);

    const walletCss = readFileSync(join(import.meta.dirname, "Wallet.module.css"), "utf8");
    expect(walletCss).toContain("width: 30px;\n  height: 30px;");
    expect(walletCss).toContain("width: 28px;\n    height: 28px;");
    expect(walletCss).toContain(".profileAnchor {\n    display: none;\n  }");
  });
});
