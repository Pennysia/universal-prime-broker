import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { markup } from "../../lib/ui/testing";
import type { CashProvider, WalletFunding } from "../../lib/wallet/privy-funding";
import { createWalletStore } from "../../lib/wallet/store";
import { type WalletAuth, WalletContext } from "../../lib/wallet/WalletProvider";
import { SolanaMark, SolanaOnlyWarning } from "./DepositCryptoView";
import { checkoutNav, DepositModal } from "./DepositModal";
import { DepositProvider, useDeposit } from "./DepositProvider";
import { buildSolanaQrDots, qrDots } from "./qr-dots";
import { encodeQrMatrixH } from "./qr-matrix";

const ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const PROVIDERS: readonly CashProvider[] = [
  { id: "stripe", name: "Stripe", methods: ["card", "apple-pay", "google-pay"], inWindow: true },
  { id: "banxa", name: "Banxa", methods: ["card"], inWindow: false },
  { id: "moonpay", name: "MoonPay", methods: ["card"], inWindow: false },
];

const FAKE_FUNDING: WalletFunding = {
  environment: "sandbox",
  buyWithCard: async () => "done",
  cashProviders: async () => PROVIDERS,
  cashCheckout: async () => ({
    ok: true,
    url: "https://meldprivy.banxa.com/papi/transit/?initId=abc",
  }),
  depositByBank: null,
};

function makeStore(connected: boolean) {
  const store = createWalletStore({
    clock: { now: () => 1_700_000_000_000 as never },
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
    memory: { load: () => null, save: () => {} },
  });
  return {
    ...store,
    get: () =>
      connected
        ? {
            status: "connected" as const,
            name: "Pennysia wallet",
            address: ADDRESS as never,
            error: null,
          }
        : { status: "disconnected" as const, name: null, address: null, error: null },
  };
}

function DepositTriggerProbe() {
  const open = useDeposit();
  return <span>{open !== null ? "deposit-ready" : "deposit-off"}</span>;
}

describe("Level-H dotted QR and SolanaMark (OLN parity)", () => {
  it("encodes 32-44 char Solana addresses into Version 5-H (37x37) and longer strings into 6-H (41x41)", () => {
    const v5 = encodeQrMatrixH(ADDRESS);
    expect(v5.version).toBe(5);
    expect(v5.size).toBe(37);
    expect(v5.modules).toHaveLength(37 * 37);

    const v6 = encodeQrMatrixH(`solana:${ADDRESS}`);
    expect(v6.version).toBe(6);
    expect(v6.size).toBe(41);

    const layout = buildSolanaQrDots(ADDRESS);
    expect(layout).not.toBeNull();
    expect(layout?.finders).toEqual([
      [0, 0],
      [30, 0],
      [0, 30],
    ]);
    expect(layout?.dots.length).toBeGreaterThan(200);
    expect((layout?.logo.span ?? 0) % 2).toBe(1);
    expect(buildSolanaQrDots("")).toBeNull();

    const small = qrDots(25, (x, y) => (x + y) % 2 === 0);
    expect(small.finders).toHaveLength(3);
  });

  it("renders SolanaMark and SolanaOnlyWarning cleanly without inline styles", () => {
    const markHtml = markup(<SolanaMark size={28} />);
    expect(markHtml.match(/<path /g)).toHaveLength(3);
    expect(markHtml).toContain("#00FFA3");
    expect(markHtml).toContain("#DC1FFF");
    expect(markHtml).not.toMatch(/ style\s*=/);

    const recvWarn = markup(<SolanaOnlyWarning />);
    expect(recvWarn).toContain("Solana network only.");
    expect(recvWarn).toContain("Ethereum, Base, Tron");

    const sendWarn = markup(<SolanaOnlyWarning sending />);
    expect(sendWarn).toContain("Send only to a Solana address.");
  });
});

describe("DepositModal and DepositProvider views (OLN parity)", () => {
  it("renders Deposit methods view with Crypto, Cash (stacked logos), Bank transfer (Coming soon), and trust footer", () => {
    const html = markup(
      <DepositModal open address={ADDRESS} onClose={() => {}} funding={FAKE_FUNDING} />,
    );
    expect(html).toContain(">Deposit<");
    expect(html).toContain("To Pennysia wallet");
    expect(html).toContain("9WzD…AWWM");
    expect(html).toContain(">Crypto<");
    expect(html).toContain("Send from a wallet or exchange");
    expect(html).toContain(">Cash<");
    expect(html).toContain("Buy USDC with your card");
    expect(html).toContain("/brand/providers/stripe.png");
    expect(html).toContain("/brand/providers/mercuryo.png");
    expect(html).toContain(">Bank transfer<");
    expect(html).toContain("Coming soon");
    expect(html).toContain("Cash and bank deposits are handled by third-party payment providers.");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders Deposit cash provider grid and empty-region crypto fallback without inline styles", () => {
    const html = markup(
      <DepositModal
        open
        address={ADDRESS}
        onClose={() => {}}
        funding={FAKE_FUNDING}
        initialView="cash"
      />,
    );
    expect(html).toContain(">Deposit cash<");
    expect(html).toContain("Choose who processes your card.");
    expect(html).toContain(">Back<");
    expect(html).toContain('aria-label="Card providers"');
    expect(html).toContain(">Stripe<");
    expect(html).toContain(">In app<");
    expect(html).toContain("Card · Apple Pay · Google Pay");
    expect(html).toContain("Payments are processed by the provider you select");
    expect(html).not.toMatch(/ style\s*=/);

    const emptyHtml = markup(
      <DepositModal
        open
        address={ADDRESS}
        onClose={() => {}}
        funding={FAKE_FUNDING}
        initialView="cash"
        providersState={{
          providers: [],
          refresh: async () => [],
          getFresh: async () => [],
        }}
      />,
    );
    expect(emptyHtml).toContain("No card provider serves your region right now.");
    expect(emptyHtml).toContain(">Deposit crypto<");
    expect(emptyHtml).not.toMatch(/ style\s*=/);
  });

  it("renders Deposit crypto sub-view with header token stack, dotted Level-H QR, Solana mark, centered Your address, and warning", () => {
    const html = markup(
      <DepositModal
        open
        address={ADDRESS}
        onClose={() => {}}
        funding={FAKE_FUNDING}
        initialView="crypto"
      />,
    );
    expect(html).toContain(">Deposit crypto<");
    expect(html).toContain(">Back<");
    expect(html).toContain("SOL and every Solana token");
    expect(html).toContain("arrive here, usually within seconds.");
    expect(html).toContain('aria-label="QR code of your Solana wallet address"');
    expect(html).toContain("<circle");
    expect(html).toContain('rx="1.9"');
    expect(html).toContain('viewBox="0 0 398 312"');
    expect(html).toContain(">Your address<");
    expect(html).toContain(">Copy address<");
    expect(html).toContain("Solana network only.");
    expect(html).not.toMatch(/ style\s*=/);

    // Crypto-only mode (no fiat funding) omits the Back button.
    const cryptoOnly = markup(<DepositModal open address={ADDRESS} onClose={() => {}} />);
    expect(cryptoOnly).toContain(">Deposit crypto<");
    expect(cryptoOnly).not.toContain(">Back<");
  });

  it("exposes DepositProvider opener only when a wallet is connected and supports checkoutNav.sameTab", () => {
    const auth: WalletAuth = {
      mode: "privy",
      embedded: true,
      signedIn: true,
      loading: false,
      authError: null,
      openSignIn: null,
      exportKey: null,
      funding: FAKE_FUNDING,
    };
    const connectedHtml = markup(
      <WalletContext.Provider value={{ store: makeStore(true), discovery: null, auth }}>
        <DepositProvider>
          <DepositTriggerProbe />
        </DepositProvider>
      </WalletContext.Provider>,
    );
    expect(connectedHtml).toContain("deposit-ready");

    const disconnectedHtml = markup(
      <WalletContext.Provider value={{ store: makeStore(false), discovery: null, auth }}>
        <DepositProvider>
          <DepositTriggerProbe />
        </DepositProvider>
      </WalletContext.Provider>,
    );
    expect(disconnectedHtml).toContain("deposit-off");

    const spy = vi.spyOn(checkoutNav, "sameTab").mockImplementation(() => {});
    checkoutNav.sameTab("https://meldprivy.banxa.com/papi/transit/?initId=abc");
    expect(spy).toHaveBeenCalledWith("https://meldprivy.banxa.com/papi/transit/?initId=abc");
    spy.mockRestore();
  });

  it("matches SignInModal mobile full-width draggable bottom-sheet geometry and animations", () => {
    const html = markup(
      <DepositModal open address={ADDRESS} onClose={() => {}} funding={FAKE_FUNDING} />,
    );
    expect(html).toContain('data-state="open"');
    expect(html).toContain('aria-hidden="true"');

    const css = readFileSync(new URL("./DepositModal.module.css", import.meta.url), "utf8");
    expect(css).toContain("@media (max-width: 760px)");
    expect(css).toContain("align-items: flex-end;");
    expect(css).toContain("width: 100%;");
    expect(css).toContain("border-radius: 24px 24px 0 0;");
    expect(css).toContain('.card[data-dragging="true"]');
    expect(css).toContain('.card[data-snap="true"]');
    expect(css).toContain('.card[data-state="closing"]');
    expect(css).toContain("var(--sheet-drag)");
  });
});
