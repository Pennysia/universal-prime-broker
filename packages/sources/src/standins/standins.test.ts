import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { isWalletAddress } from "./discover";
import {
  loadStandIns,
  STAND_IN_FILE,
  STAND_INS,
  STAND_INS_PER_TOKEN,
  standInsFor,
} from "./standins";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const file = (wallets: Record<string, string[]>) => ({
  generatedAt: "2026-12-11",
  method: "test",
  wallets,
});

describe("the committed stand-ins", () => {
  it("lists on-curve wallets for every reviewed token but the known gaps", () => {
    // 2026-12-10 / 2026-12-11: no recent pool swapper held >= 0.01 in an unfrozen
    // canonical ATA for these tokens; a visitor selling them without a wallet gets
    // needs_wallet from Jupiter.
    const gaps = new Set(["mSOL", "cbBTC", "dSOL", "bbSOL", "SPCX", "AMZN"]);
    for (const token of REVIEWED_TOKENS) {
      expect(STAND_IN_FILE.wallets[token.mint], token.symbol).toBeDefined();
      const wallets = standInsFor(token.mint);
      expect(wallets.length > 0, token.symbol).toBe(!gaps.has(token.symbol));
      expect(wallets.length).toBeLessThanOrEqual(STAND_INS_PER_TOKEN);
      for (const wallet of wallets) expect(isWalletAddress(wallet), wallet).toBe(true);
    }
  });

  it("lists only reviewed mints", () => {
    const reviewed = new Set<string>(REVIEWED_TOKENS.map((t) => t.mint));
    for (const mint of STAND_INS.keys()) expect(reviewed.has(mint), mint).toBe(true);
  });
});

describe("loadStandIns", () => {
  it("refuses an off-curve address, a repeat, too many and a bad date", () => {
    const pda = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";
    expect(() => loadStandIns(file({ [USDC]: [pda] }))).toThrow(/not a wallet/);
    expect(() => loadStandIns(file({ [USDC]: [WALLET, WALLET] }))).toThrow(/repeated/);
    expect(() =>
      loadStandIns(file({ [USDC]: Array(STAND_INS_PER_TOKEN + 1).fill(WALLET) })),
    ).toThrow();
    expect(() => loadStandIns(file({ nope: [WALLET] }))).toThrow(/bad mint/);
    expect(() => loadStandIns({ ...file({}), generatedAt: "today" })).toThrow(/generatedAt/);
  });

  it("returns an empty list for a mint without stand-ins", () => {
    expect(loadStandIns(file({ [USDC]: [WALLET] })).get(USDC as never)).toEqual([WALLET]);
    expect(standInsFor("11111111111111111111111111111112" as never)).toEqual([]);
  });
});
