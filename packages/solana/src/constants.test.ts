import { base58Decode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import {
  extensionVerdict,
  JITO_TIP_ACCOUNTS,
  NOZOMI_TIP_ACCOUNTS,
  PROGRAMS,
  SENDER_TIP_ACCOUNTS,
  TIP_ACCOUNTS,
  TOKEN_2022_EXTENSIONS,
  WSOL_MINT,
} from "./constants";

const all = [
  ...PROGRAMS.map((p) => p.address),
  WSOL_MINT,
  ...SENDER_TIP_ACCOUNTS,
  ...JITO_TIP_ACCOUNTS,
  ...NOZOMI_TIP_ACCOUNTS,
];

describe("constants", () => {
  it("are 32-byte base58 addresses and unique", () => {
    for (const a of all) expect(base58Decode(a)?.length, a).toBe(32);
    expect(new Set(all).size).toBe(all.length);
  });

  it("list every tip account with its service", () => {
    expect(SENDER_TIP_ACCOUNTS).toHaveLength(10);
    expect(JITO_TIP_ACCOUNTS).toHaveLength(8);
    expect(NOZOMI_TIP_ACCOUNTS).toHaveLength(17);
    expect(TIP_ACCOUNTS.size).toBe(35);
    expect(new Set(JITO_TIP_ACCOUNTS.map((a) => TIP_ACCOUNTS.get(a)?.service))).toEqual(
      new Set(["Jito"]),
    );
  });

  it("give every program a dated source", () => {
    for (const p of PROGRAMS) expect(p.source).toMatch(/\(.*\d{4}-\d{2}-\d{2}\)$/);
  });
});

describe("Token-2022 extensions", () => {
  it("match the ExtensionType ids we screen for", () => {
    const byId = new Map(TOKEN_2022_EXTENSIONS.map((e) => [e.id, e]));
    expect(byId.get(1)?.name).toBe("TransferFeeConfig");
    expect(byId.get(10)?.name).toBe("InterestBearingConfig");
    expect(byId.get(12)?.name).toBe("PermanentDelegate");
    expect(byId.get(14)?.name).toBe("TransferHook");
    expect(byId.get(25)?.name).toBe("ScaledUiAmount");
    expect(byId.get(26)?.name).toBe("Pausable");
    expect(new Set(TOKEN_2022_EXTENSIONS.map((e) => e.id)).size).toBe(TOKEN_2022_EXTENSIONS.length);
  });

  it("refuse the screened ones and any id not reviewed", () => {
    for (const id of [1, 10, 12, 14, 25, 26]) expect(extensionVerdict(id)).not.toBeNull();
    expect(extensionVerdict(19)).toBeNull();
    expect(extensionVerdict(7)).toBeNull();
    expect(extensionVerdict(99)).toEqual({
      name: "Extension99",
      refused: "extension not reviewed",
    });
  });
});
