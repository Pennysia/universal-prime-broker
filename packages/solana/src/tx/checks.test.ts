import { lamports } from "@upb/core/model/amount";
import type { CheckId } from "@upb/core/model/order";
import { describe, expect, it } from "vitest";
import { TOKEN_2022_PROGRAM, WSOL_MINT } from "../constants";
import { buildChecks } from "./checks";
import { checkEffects } from "./effects";
import { normaliseSim } from "./sim";
import { AMOUNT, type Case, FLOOR, TIP_LAMPORTS, WALLET } from "./testing";
import { DELIVERED, SPL_RENT, simResult, simulated, T22_RENT } from "./testing-sim";

const ALL: CheckId[] = [
  "built_by_us",
  "grammar",
  "swap_allowed",
  "output_guard",
  "input_guard",
  "simulated_delivery",
  "delivery_in_guard",
  "no_approvals",
  "other_accounts_unchanged",
  "sol_spend",
];

async function happy(kind: Case) {
  const s = await simulated(kind);
  const n = normaliseSim(simResult(s), s.info.writable, s.pre, s.info.values.limit, WALLET);
  const t22 = s.c.accounts.buy.program === TOKEN_2022_PROGRAM;
  const effects = checkEffects(n, {
    accounts: s.c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: TIP_LAMPORTS,
    outputRent: lamports(t22 ? T22_RENT : SPL_RENT),
    instructions: s.c.instructions,
  });
  return buildChecks({
    info: s.info,
    effects,
    accounts: s.c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
  });
}

describe("buildChecks", () => {
  it.each(["token_token", "sol_token", "token_sol"] as const)(
    "%s lists all 10 checks",
    async (kind) => {
      const checks = await happy(kind);
      expect(checks.map((c) => c.id)).toEqual(ALL);
      expect(checks.every((c) => c.ok && c.detail.length > 0)).toBe(true);
    },
  );

  it("states the reviewed numbers as structured amounts, none in the text", async () => {
    const checks = await happy("token_token");
    const find = (id: CheckId) => checks.find((c) => c.id === id);
    const s = await simulated("token_token");
    const { sell, buy } = s.c.accounts;
    expect(find("swap_allowed")?.detail).toBe("Test router: route");
    expect(find("output_guard")?.amounts).toEqual([
      { label: "At least", amount: { mint: buy.mint, raw: FLOOR } },
    ]);
    expect(find("input_guard")?.amounts).toEqual([
      { label: "At most", amount: { mint: sell.mint, raw: AMOUNT } },
    ]);
    expect(find("simulated_delivery")?.amounts).toEqual([
      { label: "Delivered", amount: { mint: buy.mint, raw: DELIVERED } },
      { label: "Minimum", amount: { mint: buy.mint, raw: FLOOR } },
    ]);
    expect(find("grammar")?.detail).toBe("11 instructions in the allowed order, one swap");
    for (const check of checks) {
      for (const { amount } of check.amounts)
        expect(check.detail).not.toContain(String(amount.raw));
    }
  });

  it("names the wSOL route when buying SOL", async () => {
    const checks = await happy("token_sol");
    expect(checks.find((c) => c.id === "delivery_in_guard")?.detail).toContain("wSOL");
  });

  it("states SOL received, never a negative spend, when buying SOL", async () => {
    const received = (await happy("token_sol")).find((c) => c.id === "sol_spend");
    expect(received?.detail).toBe("Net SOL received, after fee and tip");
    expect(received?.amounts.map((a) => [a.label, a.amount.mint])).toEqual([
      ["Received", WSOL_MINT],
      ["Fee and tip at most", WSOL_MINT],
    ]);
    expect(received?.amounts.every((a) => a.amount.raw >= 0n)).toBe(true);
    const spent = (await happy("sol_token")).find((c) => c.id === "sol_spend");
    expect(spent?.detail).toBe("SOL spent within its bound");
    expect(spent?.amounts.map((a) => a.label)).toEqual(["Spent", "At most"]);
    const [used, bound] = spent?.amounts ?? [];
    expect(used !== undefined && bound !== undefined && used.amount.raw <= bound.amount.raw).toBe(
      true,
    );
  });
});
