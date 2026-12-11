import type { Wallet } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { validateWallet, walletErrorLine } from "../../lib/report/wallet-input";
import { markup } from "../../lib/ui/testing";
import { WalletForm } from "./WalletForm";

const WALLET = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj" as Wallet;

describe("validateWallet", () => {
  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["0x52908400098527886E0F7030069857D2E4169EE7", "characters"],
    ["8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxI", "characters"],
    ["8sLbNZoA1cfnvMJLPfp98ZLA nFSYCFApfJKMbiXNLwxj", "characters"],
    ["8sLbNZoA1cfnvMJLPf", "length"],
    [`${WALLET}${WALLET}`, "length"],
    ["11111111111111111111111111111111z", "address"],
    ["zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", "address"],
  ])("refuses %j (%s)", (text, reason) => {
    expect(validateWallet(text)).toEqual({ ok: false, reason });
  });

  it.each([
    [WALLET, WALLET],
    [`  ${WALLET}\n`, WALLET],
    ["11111111111111111111111111111111", "11111111111111111111111111111111"],
  ])("accepts %j", (text, wallet) => {
    expect(validateWallet(text)).toEqual({ ok: true, wallet });
  });

  it("has one line per reason", () => {
    for (const reason of ["empty", "characters", "length", "address"] as const) {
      expect(walletErrorLine(reason)).toMatch(/^[A-Z].*\.$/);
    }
  });
});

describe("WalletForm", () => {
  it("is prefilled when a wallet address is provided", () => {
    const html = markup(<WalletForm initial={WALLET} onSubmit={() => {}} />);
    expect(html).toContain(`value="${WALLET}"`);
    expect(html).toContain(">Run report</button>");
    expect(html).not.toContain('role="alert"');
  });

  it("shows the last attempt's error line and a busy button", () => {
    const html = markup(<WalletForm busy error="Service unavailable." onSubmit={() => {}} />);
    expect(html).toContain('role="alert">Service unavailable.</p>');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Starting<\/button>/);
  });

  it("offers a connected-wallet shortcut chip when connected and not yet filled", () => {
    const emptyHtml = markup(<WalletForm connectedWallet={WALLET} onSubmit={() => {}} />);
    expect(emptyHtml).toContain("Use connected wallet (8sLb…Lwxj)");
    const filledHtml = markup(
      <WalletForm initial={WALLET} connectedWallet={WALLET} onSubmit={() => {}} />,
    );
    expect(filledHtml).not.toContain("Use connected wallet");
  });
});
